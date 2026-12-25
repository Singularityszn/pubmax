// The account-claim RPCs are live in production. Signed-in joins and invite
// redemptions must never fall back to account-blind writes when an account RPC
// is unavailable.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const supabase = vi.hoisted(() => ({
  rpc: vi.fn(),
  maybeSingleResults: [] as Array<{ data: unknown; error: unknown }>,
  queryCalls: [] as Array<[string, ...unknown[]]>,
}));

function chainBuilder(): Record<string, unknown> {
  const builder: Record<string, unknown> = {};
  for (const method of ["select", "update", "eq", "is", "not"]) {
    builder[method] = (...args: unknown[]) => {
      supabase.queryCalls.push([method, ...args]);
      return builder;
    };
  }
  builder.maybeSingle = async () =>
    supabase.maybeSingleResults.shift() ?? { data: null, error: null };
  return builder;
}

vi.mock("@/lib/supabase", () => ({
  hashActor: (value: string) => value,
  isSupabaseConfigured: () => true,
  requireSupabaseAdmin: () => ({ rpc: supabase.rpc, from: () => chainBuilder() }),
}));

import type { PlanState } from "@/lib/plan";
import {
  claimPlanMembership,
  linkPlanOwnerUser,
  recoverPlanMembership,
} from "@/lib/planCrewIdentity";
import { planCollaborationStore } from "@/lib/planCollaborationStore";
import { supabasePlanStore } from "@/lib/planStore";
import { defined } from "@/__tests__/helpers/defined";

const PLAN_ID = "11111111-1111-4111-8111-111111111111";
const MEMBER_ID = "33333333-3333-4333-8333-333333333333";
const USER_ID = "22222222-2222-4222-8222-222222222222";

const STATE: PlanState = {
  plan: {
    id: PLAN_ID,
    title: "Tonight",
    startTime: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    createdAt: new Date().toISOString(),
    status: "draft",
  },
  stops: [
    { venueId: "venue-a", venueName: "A", position: 0 },
    { venueId: "venue-b", venueName: "B", position: 1 },
    { venueId: "venue-c", venueName: "C", position: 2 },
  ],
  crew: [],
  context: null,
};

function missingFunction(name: string): { data: null; error: { code: string; message: string } } {
  return {
    data: null,
    error: {
      code: "PGRST202",
      message: `Could not find the function public.${name} in the schema cache`,
    },
  };
}

describe("account claim RPC failures", () => {
  beforeEach(() => {
    supabase.rpc.mockReset();
    supabase.maybeSingleResults = [];
    supabase.queryCalls = [];
    vi.spyOn(supabasePlanStore, "get").mockResolvedValue(STATE);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("refuses a signed-in join when the account join function is unavailable", async () => {
    supabase.maybeSingleResults.push({ data: { id: PLAN_ID }, error: null });
    supabase.rpc.mockImplementation(async (fn: string) =>
      fn === "join_plan_account_seat_atomic"
        ? missingFunction(fn)
        : { data: "joined", error: null });

    const result = await supabasePlanStore.join(PLAN_ID, "Priya", {
      idempotencyKey: "account-join-fallback",
      userId: USER_ID,
    });

    expect(result).toEqual({ ok: false, error: "error" });
    expect(supabase.rpc).toHaveBeenCalledOnce();
    expect(defined(supabase.rpc.mock.calls[0])[0]).toBe("join_plan_account_seat_atomic");
    expect(supabase.rpc).not.toHaveBeenCalledWith("join_plan_idempotent_atomic", expect.anything());
  });

  it("reports a genuine account-join failure rather than retrying it unguarded", async () => {
    supabase.maybeSingleResults.push({ data: { id: PLAN_ID }, error: null });
    supabase.rpc.mockResolvedValue({ data: null, error: { code: "23505", message: "duplicate key" } });

    const result = await supabasePlanStore.join(PLAN_ID, "Priya", {
      idempotencyKey: "account-join-failure",
      userId: USER_ID,
    });

    expect(result).toEqual({ ok: false, error: "error" });
    expect(supabase.rpc).toHaveBeenCalledOnce();
  });

  it("does not pre-read or mutate an account seat when the account join function is unavailable", async () => {
    supabase.maybeSingleResults.push({ data: { id: PLAN_ID }, error: null });
    supabase.rpc.mockResolvedValue(missingFunction("join_plan_account_seat_atomic"));

    const result = await supabasePlanStore.join(PLAN_ID, "Priya", {
      idempotencyKey: "account-join-second-seat",
      userId: USER_ID,
    });

    expect(result).toEqual({ ok: false, error: "error" });
    expect(supabase.rpc).toHaveBeenCalledOnce();
    expect(defined(supabase.rpc.mock.calls[0])[0]).toBe("join_plan_account_seat_atomic");
    expect(supabase.queryCalls).not.toContainEqual(["eq", "user_id", USER_ID]);
  });

  it("refuses a signed-in invite redemption when the account function is unavailable", async () => {
    supabase.rpc.mockImplementation(async (fn: string) =>
      fn === "redeem_plan_account_invite_seat_atomic"
        ? missingFunction(fn)
        : { data: "joined", error: null });

    const result = await planCollaborationStore().redeemInviteAndJoin(
      PLAN_ID,
      "invite-token",
      "Priya",
      new Date(),
      { idempotencyKey: "account-redeem-fallback", userId: USER_ID },
    );

    expect(result).toEqual({ ok: false, error: "error" });
    expect(supabase.rpc).toHaveBeenCalledOnce();
    expect(defined(supabase.rpc.mock.calls[0])[0]).toBe("redeem_plan_account_invite_seat_atomic");
    expect(supabase.rpc).not.toHaveBeenCalledWith("redeem_plan_invite_idempotent_atomic", expect.anything());
  });

  it("does not pre-read or consume an invite when the account function is unavailable", async () => {
    supabase.rpc.mockResolvedValue(missingFunction("redeem_plan_account_invite_seat_atomic"));

    const result = await planCollaborationStore().redeemInviteAndJoin(
      PLAN_ID,
      "invite-token",
      "Priya",
      new Date(),
      { idempotencyKey: "account-redeem-second-seat", userId: USER_ID },
    );

    expect(result).toEqual({ ok: false, error: "error" });
    expect(supabase.rpc).toHaveBeenCalledOnce();
    expect(defined(supabase.rpc.mock.calls[0])[0]).toBe("redeem_plan_account_invite_seat_atomic");
    expect(supabase.rpc).not.toHaveBeenCalledWith("redeem_plan_invite_idempotent_atomic", expect.anything());
    expect(supabase.queryCalls).not.toContainEqual(["eq", "user_id", USER_ID]);
  });

  it("stamps the Plan owner through the configured store", async () => {
    supabase.maybeSingleResults.push({ data: { id: PLAN_ID }, error: null });

    await expect(linkPlanOwnerUser(PLAN_ID, USER_ID)).resolves.toBe(true);
  });

  it.each([
    ["claim_plan_membership", () => claimPlanMembership(PLAN_ID, MEMBER_ID, USER_ID), "error"],
    ["recover_plan_account_membership_atomic", () => recoverPlanMembership(PLAN_ID, USER_ID, "member-token"), { ok: false, error: "error" }],
  ])("answers a retryable error when %s is unavailable", async (name, call, expected) => {
    supabase.rpc.mockResolvedValue(missingFunction(name));

    await expect(call()).resolves.toEqual(expected);
    expect(supabase.queryCalls).toEqual([]);
  });
});
