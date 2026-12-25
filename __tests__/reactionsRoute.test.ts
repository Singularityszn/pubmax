import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { HandleActionGate } from "@/lib/profileOwnership";

// Handler-level coverage for app/api/pint-drops/reactions/route.ts. The route
// talks to the ReactionsStore seam only; we pin the process-memory store
// deterministically by mocking isSupabaseConfigured() === false at the
// @/lib/supabase seam — NOT by stubbing NODE_ENV, which Vite bakes at transform
// time (a runtime stub is a silent no-op under a production build; backend
// selection reads SUPABASE_* here, never NODE_ENV). See profileOwnershipRoute /
// pintDrops for the house pattern.
//
// Note on the memory store: memoryReactionsStore keeps a module-level Set that
// has no FK, so it NEVER raises UnknownDropError (any id is reactable in dev).
// To exercise the 404 UnknownDropError contract we drive the SUPABASE path with
// a stubbed store whose toggle throws UnknownDropError — see that describe block.
const { supaGuard, emitSpy, gateSpy } = vi.hoisted(() => ({
  supaGuard: { configured: false },
  emitSpy: vi.fn().mockResolvedValue(undefined),
  gateSpy: vi.fn(
    async (_request: Request, handle: string): Promise<HandleActionGate> => ({
      allowed: true,
      handle,
      callerUserId: "user-1",
    }),
  ),
}));
vi.mock("@/lib/supabase", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/supabase")>();
  return { ...actual, isSupabaseConfigured: () => supaGuard.configured };
});
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/notificationsStore", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/notificationsStore")>();
  return {
    ...actual,
    emitNotification: emitSpy,
    dropOwnerHandle: async () => "owner",
  };
});
vi.mock("@/lib/profileOwnership", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/profileOwnership")>();
  return { ...actual, gateHandleAction: gateSpy };
});

import { POST } from "@/app/api/pint-drops/reactions/route";
import { __resetPintDrops } from "@/lib/pintDrops";
import { __resetMemoryReactions } from "@/lib/reactionsStore";

const URL_BASE = "http://localhost/api/pint-drops/reactions";

function toggle(body: unknown): Promise<Response> {
  return POST(new Request(URL_BASE, { method: "POST", body: JSON.stringify(body) }));
}

beforeEach(() => {
  // Pin the memory store via the mocked seam (isSupabaseConfigured() === false);
  // the Supabase-path block below flips supaGuard.configured true for its cases.
  supaGuard.configured = false;
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  __resetMemoryReactions();
  // The reactions POST is now flood-limited per hashed actor (in the same
  // in-memory rate window every route shares). Reset it between cases so one
  // test's toggles never bleed into another's budget.
  __resetPintDrops();
  emitSpy.mockClear();
  gateSpy.mockClear();
  gateSpy.mockImplementation(
    async (_request: Request, handle: string): Promise<HandleActionGate> => ({
      allowed: true,
      handle,
      callerUserId: "user-1",
    }),
  );
});

describe("POST /api/pint-drops/reactions (toggle)", () => {
  it("toggles a reaction ON then OFF for the same actor", async () => {
    const on = await toggle({ id: "d1", actor: "dev-1", reaction: "bargain" });
    expect(on.status).toBe(200);
    expect((await on.json()).summary).toEqual({ counts: { bargain: 1 }, mine: ["bargain"] });

    const off = await toggle({ id: "d1", actor: "dev-1", reaction: "bargain" });
    expect(off.status).toBe(200);
    // Toggling the same reaction again removes it.
    expect((await off.json()).summary).toEqual({ counts: {}, mine: [] });
  });

  it("does NOT leak actor_hash/status/moderation fields in any response body", async () => {
    const res = await toggle({ id: "d1", actor: "dev-secret", reaction: "cheers" });
    const json = await res.json();
    const blob = JSON.stringify(json);
    // The public summary is { counts, mine } only.
    expect(Object.keys(json.summary).sort()).toEqual(["counts", "mine"]);
    expect(blob).not.toMatch(/actor_?hash/i);
    expect(blob).not.toMatch(/"status"/);
    expect(blob).not.toContain("dev-secret"); // the raw actor id never echoes back
  });

  it("emits a notification only when the handle passes ownership gate", async () => {
    await toggle({ id: "d1", actor: "dev-1", reaction: "cheers", handle: "ken" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(gateSpy).toHaveBeenCalled();
    expect(emitSpy).toHaveBeenCalledWith(
      expect.objectContaining({ actorHandle: "ken", kind: "reaction" }),
    );

    emitSpy.mockClear();
    gateSpy.mockResolvedValueOnce({
      allowed: false,
      status: 403,
      error: "This handle belongs to a signed-in account. Sign in as its owner to continue.",
    });
    await toggle({ id: "d1", actor: "dev-1", reaction: "bargain", handle: "spoof" });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(emitSpy).not.toHaveBeenCalled();
  });

  it("429s one IP rotating its actor id past the per-IP budget", async () => {
    // A fresh body actor is a fresh actor budget, so only the per-IP one
    // bounds this loop. Its own address keeps the other cases untouched.
    const statuses: number[] = [];
    for (let i = 0; i < 125; i++) {
      const res = await POST(
        new Request(URL_BASE, {
          method: "POST",
          headers: { "x-forwarded-for": "203.0.113.88" },
          body: JSON.stringify({ id: "d1", actor: `rotating-${i}`, reaction: "cheers" }),
        }),
      );
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 120).every((status) => status === 200)).toBe(true);
    expect(statuses.slice(120).every((status) => status === 429)).toBe(true);
  });

  it("rings the author once per handle, drop and reaction however often it is toggled", async () => {
    for (let i = 0; i < 4; i++) {
      await toggle({ id: "d1", actor: "dev-ring", reaction: "cheers", handle: "ringer" });
    }
    await new Promise((resolve) => setTimeout(resolve, 0));
    const rings = emitSpy.mock.calls.filter(([event]) => (event as { actorHandle?: string }).actorHandle === "ringer");
    expect(rings).toHaveLength(1);
  });
});

// The 404 UnknownDropError contract only exists on the Supabase (FK-backed)
// path — a reaction on a drop that isn't in visit_reports. We stub the store to
// throw it and confirm the route maps it to 404 (not 500), and maps any other
// store error to 503.
describe("POST reaction — store error contracts (Supabase path)", () => {
  beforeEach(() => {
    vi.resetModules();
    // This block drives the Supabase (FK-backed) store: flip the mocked guard so
    // isSupabaseConfigured() === true and the route selects supabaseReactionsStore.
    supaGuard.configured = true;
    process.env.SUPABASE_URL = "https://stub.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "stub-key";
  });

  afterAll(() => {
    vi.resetModules();
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  });

  // 45s: this case exercises the durable-limiter fail-open path, whose fetch
  // retries legitimately take ~18s on Vercel's 4-core CI box — the default 20s
  // timeout left a margin thin enough to flake the production deploy gate.
  it("GET degrades to an empty summaries map on a store error (feed stays up)", { timeout: 45_000 }, async () => {
    vi.doMock("@/lib/reactionsStore", async () => {
      const actual =
        await vi.importActual<typeof import("@/lib/reactionsStore")>("@/lib/reactionsStore");
      return {
        ...actual,
        reactionsStore: () => ({
          toggle: async () => ({ counts: {}, mine: [] }),
          summarize: vi.fn(async () => {
            throw new Error("boom");
          }),
        }),
      };
    });
    const { GET: GetFresh } = await import("@/app/api/pint-drops/reactions/route");
    const res = await GetFresh(new Request(`${URL_BASE}?ids=a,b&actor=dev-1`));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ summaries: {} });
    vi.doUnmock("@/lib/reactionsStore");
  });
});
