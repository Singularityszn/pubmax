import { beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", async (original) => ({ ...await original<typeof import("next/server")>(), after: () => undefined }));
vi.mock("@/lib/supabase", async (importOriginal) => ({ ...await importOriginal<typeof import("@/lib/supabase")>(), isSupabaseConfigured: () => false }));
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/authServer", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/authServer")>(),
  verifyCallerAuth: async (request: Request) => (await import("./helpers/inviteRsvpAccount")).testAccountVerification(request),
}));
const claim = vi.hoisted(() => ({ fails: false }));
vi.mock("@/lib/planCrewIdentity", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/planCrewIdentity")>();
  return {
    ...actual,
    claimPlanMembership: async (...args: Parameters<typeof actual.claimPlanMembership>) =>
      claim.fails ? "error" as const : actual.claimPlanMembership(...args),
  };
});

import { POST as CREATE } from "@/app/api/plans/route";
import { __resetMemoryPlans, memoryPlanHostUserId } from "@/lib/planStore";
import { __resetPintDrops } from "@/lib/pintDrops";
import { __resetMemoryProfiles, memoryProfileStore } from "@/lib/profileStore";
import { accountWithHandle, AUTH_UNAVAILABLE_HEADERS, signedInAs } from "./helpers/inviteRsvpAccount";

function save(headers: Record<string, string>, creatorName = "@bank_host", key = `plan-save-${crypto.randomUUID()}`) {
  return CREATE(new Request("http://localhost/api/plans", {
    method: "POST",
    headers: { "idempotency-key": key, ...headers },
    body: JSON.stringify({
      title: "Friday near Bank",
      startTime: "2026-07-11T17:30:00.000Z",
      creatorName,
      stops: [{ venueId: "venue-xjf3n0" }, { venueId: "venue-16pnwmm" }],
    }),
  }));
}

beforeEach(() => {
  vi.restoreAllMocks();
  claim.fails = false;
  __resetPintDrops();
  __resetMemoryPlans();
  __resetMemoryProfiles();
});

it.each([
  ["signed out", {}, 401, "UNAUTHENTICATED"],
  ["signed in without a handle", signedInAs("user-no-handle"), 403, "HANDLE_REQUIRED"],
  ["unable to check the sign-in", AUTH_UNAVAILABLE_HEADERS, 503, undefined],
])("refuses to save a Plan %s", async (_name, headers, status, code) => {
  const response = await save(headers);
  expect(response.status).toBe(status);
  if (code) expect((await response.json()).code).toBe(code);
});

it.each([
  ["signed out", {}, 401],
  ["without a handle", signedInAs("user-no-handle"), 403],
])("refuses to publish a comparison vote %s", async (_name, headers, status) => {
  const response = await CREATE(new Request("http://localhost/api/plans", {
    method: "POST", headers: { "idempotency-key": `comparison-${crypto.randomUUID()}`, ...headers },
    body: JSON.stringify({ startTime: "2026-07-11T17:30:00.000Z", shortlist: { comparisonVenueIds: ["venue-a", "venue-b"] } }),
  }));
  expect(response.status).toBe(status);
  expect(response.headers.get("set-cookie")).toBeNull();
});

it("saves a Plan for a signed-in account with a handle", async () => {
  expect((await save(await accountWithHandle("bank_host"))).status).toBe(201);
});

it("names the host from the verified account and gives that account the host seat", async () => {
  await accountWithHandle("someone_else");
  const response = await save(await accountWithHandle("bank_host"), "@someone_else");
  expect(response.status).toBe(201);
  const { plan } = await response.json() as { plan: { plan: { id: string }; crew: Array<{ name: string }> } };
  expect(plan.crew[0]?.name).toBe("@bank_host");
  expect(memoryPlanHostUserId(plan.plan.id)).toBe("user-bank_host");
});

it("refuses a retryable answer without a capability when the host seat cannot be claimed, and a retry claims it", async () => {
  const headers = await accountWithHandle("bank_host");
  const key = `plan-save-${crypto.randomUUID()}`;
  claim.fails = true;
  const refused = await save(headers, "@bank_host", key);
  expect(refused.status).toBe(503);
  expect(await refused.json()).toMatchObject({ code: "PLAN_CREATE_UNAVAILABLE", retryable: true });
  expect(refused.headers.get("set-cookie")).toBeNull();

  claim.fails = false;
  const retried = await save(headers, "@bank_host", key);
  expect(retried.status).toBe(201);
  const { plan } = await retried.json() as { plan: { plan: { id: string } } };
  expect(memoryPlanHostUserId(plan.plan.id)).toBe("user-bank_host");
});

it("replays the same Plan when the host renamed their handle between a refused save and its retry", async () => {
  const headers = await accountWithHandle("bank_host");
  const key = `plan-save-${crypto.randomUUID()}`;
  claim.fails = true;
  expect((await save(headers, "@bank_host", key)).status).toBe(503);

  claim.fails = false;
  vi.spyOn(memoryProfileStore, "getHandleByUserId").mockResolvedValue("bank_renamed");
  const retried = await save(headers, "@bank_host", key);
  expect(retried.status).toBe(201);
  const { plan } = await retried.json() as { plan: { plan: { id: string } } };
  expect(memoryPlanHostUserId(plan.plan.id)).toBe("user-bank_host");
});
