import { beforeEach, describe, expect, it, vi } from "vitest";

const { send, maybeBroadcast } = vi.hoisted(() => ({
  send: vi.fn(async (tokens: string[]) => tokens.map(token => ({ token, status: "sent" as const }))),
  maybeBroadcast: vi.fn(),
}));
vi.mock("@/lib/pushProvider", async original => ({ ...await original<typeof import("@/lib/pushProvider")>(), selectPushProvider: () => ({ send }) }));
vi.mock("@/lib/planCrewIdentity", () => ({ planCrewUserIds: async () => ({ ok: true, value: [{ memberId: "fake-member", userId: "fake-user" }] }) }));
vi.mock("@/lib/planCollaborationStore", () => ({ planCollaborationStore: () => ({ decideProposal: async () => ({ ok: true, proposal: { id: "fake-proposal", stops: [], expectedRouteRevision: 1 } }) }) }));
vi.mock("@/lib/planStore", () => ({ planStore: () => ({ update: async () => ({ ok: true }) }) }));
vi.mock("@/lib/pushSender", async original => ({ ...await original<typeof import("@/lib/pushSender")>(), maybeBroadcastNightSignalLive: maybeBroadcast }));

import { POST } from "@/app/api/plans/[id]/proposals/[proposalId]/decision/route";
import { GET } from "@/app/api/night-signals/route";
import { __resetMemoryPushTokens, memoryPushTokenStore } from "@/lib/pushTokenStore";

const planId = "11111111-1111-4111-8111-111111111111";
beforeEach(() => { __resetMemoryPushTokens(); send.mockClear(); maybeBroadcast.mockClear(); });

describe("Plan proposal updates", () => {
  it("delivers to the opted-in member once when a decision is retried", async () => {
    await memoryPushTokenStore.writePlanOwner({ token: "fake-device", platform: "ios" }, "fake-user", 1, undefined, undefined, 0);
    const submit = () => POST(new Request(`http://localhost/api/plans/${planId}/proposals/fake-proposal/decision`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ decision: "accepted", memberToken: "fake-member-token" }),
    }), { params: Promise.resolve({ id: planId, proposalId: "fake-proposal" }) });
    expect((await submit()).status).toBe(200);
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(1));
    expect(send.mock.calls[0]?.[0]).toEqual(["fake-device"]);
    expect((await submit()).status).toBe(200);
    await vi.waitFor(async () => expect(await memoryPushTokenStore.claimPlanUpdate(`proposal:${planId}:fake-proposal`)).toBe(false));
    expect(send).toHaveBeenCalledTimes(1);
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
