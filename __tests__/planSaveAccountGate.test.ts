import { beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/server", async (original) => ({ ...await original<typeof import("next/server")>(), after: () => undefined }));
vi.mock("@/lib/supabase", async (importOriginal) => ({ ...await importOriginal<typeof import("@/lib/supabase")>(), isSupabaseConfigured: () => false }));
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/authServer", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/authServer")>(),
  verifyCallerAuth: async (request: Request) => (await import("./helpers/inviteRsvpAccount")).testAccountVerification(request),
}));

import { POST as CREATE } from "@/app/api/plans/route";
import { __resetMemoryPlans } from "@/lib/planStore";
import { __resetPintDrops } from "@/lib/pintDrops";
import { __resetMemoryProfiles } from "@/lib/profileStore";
import { accountWithHandle, AUTH_UNAVAILABLE_HEADERS, signedInAs } from "./helpers/inviteRsvpAccount";

function save(headers: Record<string, string>) {
  return CREATE(new Request("http://localhost/api/plans", {
    method: "POST",
    headers: { "idempotency-key": `plan-save-${crypto.randomUUID()}`, ...headers },
    body: JSON.stringify({
      title: "Friday near Bank",
      startTime: "2026-07-11T17:30:00.000Z",
      creatorName: "@bank_host",
      stops: [{ venueId: "venue-xjf3n0" }, { venueId: "venue-16pnwmm" }],
    }),
  }));
}

beforeEach(() => {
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

it("saves a Plan for a signed-in account with a handle", async () => {
  expect((await save(await accountWithHandle("bank_host"))).status).toBe(201);
});
