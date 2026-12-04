import { beforeEach, describe, expect, it, vi } from "vitest";

const { send, maybeBroadcast, notice, decide, update, state } = vi.hoisted(() => ({
  send: vi.fn(async (tokens: string[]) => tokens.map(token => ({ token, status: "sent" as const }))),
  maybeBroadcast: vi.fn(),
  notice: vi.fn(),
  decide: vi.fn(),
  update: vi.fn(),
  state: vi.fn(),
}));
vi.mock("@/lib/pushProvider", async original => ({ ...await original<typeof import("@/lib/pushProvider")>(), selectPushProvider: () => ({ send }) }));
vi.mock("@/lib/planCrewIdentity", () => ({ planCrewUserIds: async () => ({ ok: true, value: [{ memberId: "fake-member", userId: "fake-user" }] }) }));
vi.mock("@/lib/planCollaborationStore", () => ({ planCollaborationStore: () => ({ decideProposal: decide }) }));
vi.mock("@/lib/planStore", async original => ({ ...await original<typeof import("@/lib/planStore")>(), planStore: () => ({ update }), planStateResult: state }));
vi.mock("@/lib/planCrewAlerts.server", () => ({ deferPlanEditNotice: notice }));
vi.mock("@/lib/pushSender", async original => {
  const actual = await original<typeof import("@/lib/pushSender")>();
  return { ...actual, fireAndForgetPush: vi.fn(actual.fireAndForgetPush), maybeBroadcastNightSignalLive: maybeBroadcast };
});

import { POST } from "@/app/api/plans/[id]/proposals/[proposalId]/decision/route";
import { GET } from "@/app/api/night-signals/route";
import { __resetMemoryPushTokens, memoryPushTokenStore } from "@/lib/pushTokenStore";
import { fireAndForgetPush } from "@/lib/pushSender";
import { __resetMemoryPlans, __setMemoryPlanOwnerUserId, memoryPlanStore } from "@/lib/planStore";

let planId: string;
beforeEach(async () => {
  __resetMemoryPlans();
  const created = await memoryPlanStore.create({ title: "Test night", startTime: "2026-07-11T17:30:00.000Z", creatorName: "Host", stops: [{ venueId: "venue-xjf3n0", venueName: "Arnos Arms", position: 0 }] });
  if (!created.ok) throw new Error("Could not create the test Plan");
  planId = created.plan.plan.id;
  __setMemoryPlanOwnerUserId(planId, "fake-user");
  __resetMemoryPushTokens(); vi.mocked(fireAndForgetPush).mockClear(); send.mockClear(); maybeBroadcast.mockClear(); notice.mockClear();
  let current = "old";
  state.mockImplementation(async () => ({ ok: true, plan: { stops: [{ venueId: current }] } }));
  update.mockResolvedValue({ ok: true, plan: { stops: [{ venueId: "new" }] } });
  decide.mockImplementation(async (_id, _token, _proposal, decision, _key, apply) => {
    if (decision === "accepted" && current === "old") {
      await apply({ stops: [{ venueId: "new" }], expectedRouteRevision: 1 });
      current = "new";
    }
    return { ok: true, proposal: { id: "fake-proposal", stops: [{ venueId: "new" }] } };
  });
});

describe("Plan proposal updates", () => {
  it("tells the host to review a changed start without sending an alert", async () => {
    await memoryPushTokenStore.writePlanOwner({ token: "fake-device", platform: "ios" }, "fake-user", 1, undefined, undefined, 0);
    decide.mockResolvedValue({ ok: false, error: "start_changed" });
    const response = await POST(new Request(`http://localhost/api/plans/${planId}/proposals/fake-proposal/decision`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision: "accepted", memberToken: "fake-member-token" }),
    }), { params: Promise.resolve({ id: planId, proposalId: "fake-proposal" }) });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ code: "PLAN_COLLAB_START_CHANGED" });
    expect(fireAndForgetPush).not.toHaveBeenCalled();
  });
  it("delivers to the opted-in member once when a decision is retried", async () => {
    await memoryPushTokenStore.writePlanOwner({ token: "fake-device", platform: "ios" }, "fake-user", 1, undefined, undefined, 0);
    const submit = () => POST(new Request(`http://localhost/api/plans/${planId}/proposals/fake-proposal/decision`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision: "accepted", memberToken: "fake-member-token" }),
    }), { params: Promise.resolve({ id: planId, proposalId: "fake-proposal" }) });
    expect((await submit()).status).toBe(200);
    expect(notice).toHaveBeenCalledWith(planId);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]?.[0]).toEqual(["fake-device"]);
    expect((await submit()).status).toBe(200);
    await vi.waitFor(async () => expect(await memoryPushTokenStore.claimPlanUpdate(`proposal:${planId}:fake-proposal`)).toBe(false));
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("notifies when the atomic decision changes the first stop without calling apply", async () => {
    state.mockResolvedValueOnce({ ok: true, plan: { stops: [{ venueId: "old" }] } });
    decide.mockResolvedValueOnce({ ok: true, proposal: { id: "fake-proposal", stops: [{ venueId: "new" }] } });
    const response = await POST(new Request(`http://localhost/api/plans/${planId}/proposals/fake-proposal/decision`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision: "accepted", memberToken: "fake-member-token" }),
    }), { params: Promise.resolve({ id: planId, proposalId: "fake-proposal" }) });
    expect(response.status).toBe(200);
    expect(notice).toHaveBeenCalledOnce();
    expect(notice).toHaveBeenCalledWith(planId);
  });

  it("does not decide a proposal when the Plan cannot be read", async () => {
    state.mockResolvedValueOnce({ ok: false });
    const response = await POST(new Request(`http://localhost/api/plans/${planId}/proposals/fake-proposal/decision`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision: "accepted", memberToken: "fake-member-token" }),
    }), { params: Promise.resolve({ id: planId, proposalId: "fake-proposal" }) });
    expect(response.status).toBe(503);
    expect(decide).not.toHaveBeenCalled();
    expect(notice).not.toHaveBeenCalled();
  });
});

describe("night-signals broadcast hook", () => {
  it("returns the signals without starting a broadcast", async () => {
    const response = await GET(new Request("http://localhost/api/night-signals"));
    expect(response.status).toBe(200);
    expect(maybeBroadcast).not.toHaveBeenCalled();
    expect(await response.json()).toHaveProperty("claims");
  });
});
