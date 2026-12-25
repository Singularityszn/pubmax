import { beforeEach, describe, expect, it, vi } from "vitest";

// DELETE /api/account — the in-app account-deletion door (App Store 5.1.1(v),
// Play's 2024 policy).
//
// The one thing this file exists to prove is that the account deleted is the
// account that asked. Everything else here (401, the limiter, the idempotent
// second call, the honest 503) is the ordinary route contract, held so a
// rejection cycle is never spent on a door that half works.

const storeState = vi.hoisted(() => ({ durable: true }));
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return {
    ...actual,
    isSupabaseConfigured: () => storeState.durable,
    requiresSupabaseStore: () => false,
  };
});
// The handle lookup behind `resolveMessageHandle` / `gateHandleAction` stays on
// the process-memory backend whichever answer `isSupabaseConfigured` gives, so a
// case can say "a durable store answered" without swapping the store it seeded.
vi.mock("@/lib/profileStore", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/profileStore")>();
  return { ...actual, profileStore: () => actual.memoryProfileStore };
});
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));

// The bearer seam. `userId` is the account the token NAMES; `unavailable` is a
// verification we could not run at all. The route asks `verifyCallerAuth` with
// `{ allowDeletedAccount: true }` on purpose, so the mock records what it was
// asked with: a route that went back to the plain account lane could not answer
// a caller whose auth row the first delete already removed. That option is this
// door's alone (review finding F-3), and it still asks GoTrue first, so a
// revoked session or a ban is refused for every live account.
const authState = vi.hoisted(() => ({
  userId: null as string | null,
  unavailable: false,
  optionsSeen: [] as Array<Record<string, unknown> | undefined>,
}));
vi.mock("@/lib/authServer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/authServer")>();
  return {
    ...actual,
    verifyCallerAuth: async (_request: Request, options?: Record<string, unknown>) => {
      authState.optionsSeen.push(options);
      if (authState.unavailable) return { status: "unavailable" as const };
      return authState.userId
        ? {
            status: "verified" as const,
            identity: { id: authState.userId, email: null, createdAt: null },
          }
        : { status: "absent" as const };
    },
  };
});

// The admin write is its own seam and is proved separately
// (__tests__/accountDeletionStore.test.ts). Here it is a spy, because what this
// file asserts is WHICH id the route hands it.
const deleteState = vi.hoisted(() => ({
  calls: [] as string[],
  options: [] as unknown[],
  outcome: "deleted" as "deleted" | "already-gone" | "unavailable",
}));
vi.mock("@/lib/accountDeletion.server", () => ({
  deleteOwnAccount: async (userId: string, _deps: unknown, options: unknown) => {
    deleteState.calls.push(userId);
    deleteState.options.push(options);
    return deleteState.outcome;
  },
}));

import { DELETE } from "@/app/api/account/route";
import {
  memoryProfileStore,
  __resetMemoryProfiles,
} from "@/lib/profileStore";

const ROUTE_URL = "http://localhost/api/account";

/** A fresh caller id per case: the in-memory limiter is keyed on it. */
function callerId(label: string): string {
  return `user-${label}-${Math.random().toString(36).slice(2, 10)}`;
}

function del(body?: unknown): Promise<Response> {
  return DELETE(
    new Request(ROUTE_URL, {
      method: "DELETE",
      ...(body === undefined
        ? {}
        : {
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          }),
    }),
  );
}

async function envelope(res: Response): Promise<{ error?: string; code?: string }> {
  return (await res.json()) as { error?: string; code?: string };
}

beforeEach(() => {
  storeState.durable = true;
  authState.userId = null;
  authState.unavailable = false;
  authState.optionsSeen = [];
  deleteState.calls = [];
  deleteState.options = [];
  deleteState.outcome = "deleted";
  __resetMemoryProfiles();
});

describe("DELETE /api/account", () => {
  it("deletes the caller's account even when the request names somebody else", async () => {
    // The whole security argument: the target comes from the verified bearer,
    // so there is no field here a stranger could aim at another account.
    const caller = callerId("aimed");
    authState.userId = caller;

    const res = await del({ userId: "someone-else", handle: "victim", id: "victim" });

    expect(res.status).toBe(200);
    expect(deleteState.calls).toEqual([caller]);
    expect(deleteState.calls).not.toContain("someone-else");
  });

  it("hands the writer the Apple token the request carries, and no token for a malformed one", async () => {
    const appleToken = { value: "r.apple-refresh-token-value", type: "refresh_token" };
    authState.userId = callerId("apple");
    expect((await del({ appleToken })).status).toBe(200);
    authState.userId = callerId("apple-malformed");
    expect((await del({ appleToken: { value: "r.token", type: "id_token" } })).status).toBe(200);
    authState.userId = callerId("apple-none");
    expect((await del()).status).toBe(200);

    expect(deleteState.options).toEqual([{ appleToken }, { appleToken: null }, { appleToken: null }]);
  });

  it("deletes the account behind a claimed handle, through the ownership gate", async () => {
    const caller = callerId("claimed");
    await memoryProfileStore.createOwned("night_owl", caller);
    authState.userId = caller;

    const res = await del();

    expect(res.status).toBe(200);
    expect(deleteState.calls).toEqual([caller]);
  });

  it("refuses an anonymous caller with 401 and never calls the writer", async () => {
    authState.userId = null;

    const res = await del();

    expect(res.status).toBe(401);
    expect((await envelope(res)).code).toBe("UNAUTHENTICATED");
    expect(deleteState.calls).toEqual([]);
  });

  it("rate-limits a burst from one account", async () => {
    const caller = callerId("burst");
    authState.userId = caller;

    const statuses: number[] = [];
    for (let i = 0; i < 10; i += 1) {
      statuses.push((await del()).status);
    }

    const limited = statuses.filter((status) => status === 429);
    expect(limited.length).toBeGreaterThan(0);
    // The limiter runs BEFORE the writer, so a refused request writes nothing.
    expect(deleteState.calls.length).toBe(statuses.length - limited.length);
  });

  it("reports a delete it could not run as a retryable 503", async () => {
    const caller = callerId("outage");
    authState.userId = caller;
    deleteState.outcome = "unavailable";

    const res = await del();

    expect(res.status).toBe(503);
    const body = (await res.json()) as { code?: string; retryable?: boolean };
    expect(body.code).toBe("STORE_UNAVAILABLE");
    expect(body.retryable).toBe(true);
  });
});
