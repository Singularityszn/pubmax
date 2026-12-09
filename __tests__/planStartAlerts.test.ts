import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PushProvider } from "@/lib/pushProvider";
vi.mock("@/lib/planStore", async (original) => (await import("./helpers/planSeatAccount")).seatsActForTheirHolder(await original<typeof import("@/lib/planStore")>()));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/planInviteRsvpAccount.server", async (original) => (await import("./helpers/inviteRsvpAccount")).signedInPlanSaves(await original<typeof import("@/lib/planInviteRsvpAccount.server")>()));
const planEffects = vi.hoisted(() => ({
  after: vi.fn<(task: Promise<unknown> | (() => Promise<unknown>)) => void>(),
  send: vi.fn<PushProvider["send"]>(async tokens => tokens.map(token => ({ token, status: "sent" }))),
}));
vi.mock("next/server", async original => ({ ...await original<typeof import("next/server")>(), after: planEffects.after }));
vi.mock("@/lib/pushProvider", async original => ({ ...await original<typeof import("@/lib/pushProvider")>(), selectPushProvider: () => ({ send: planEffects.send }) }));
vi.mock("@/lib/supabase", async original => ({ ...await original<typeof import("@/lib/supabase")>(), isSupabaseConfigured: () => false }));
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/authServer", async original => ({ ...await original<typeof import("@/lib/authServer")>(), callerUserId: async (request: Request) => request.headers.get("authorization") === "Bearer fixture-owner" ? "fixture-owner" : null }));
import { POST as CREATE } from "@/app/api/plans/route";
import { PATCH } from "@/app/api/plans/[id]/route";
import { POST as CONFIRM_SHORTLIST } from "@/app/api/plans/[id]/shortlist/route";
import { __resetPlanCollaboration } from "@/lib/planCollaborationStore";
import { deferPlanEditNotice } from "@/lib/planCrewAlerts.server";
import { __resetMemoryPlans, __setMemoryPlanOwnerUserId, memoryPlanStore } from "@/lib/planStore";
import { __resetPintDrops } from "@/lib/pintDrops";
import type { PlanState } from "@/lib/plan";
import { __resetMemoryProfiles, __seedMemoryOwnedProfile } from "@/lib/profileStore";
import { __resetMemoryPushTokens, memoryPushTokenStore } from "@/lib/pushTokenStore";
import { clearSocialMemoryBlocks, setSocialMemoryBlock, setSocialMemoryMute } from "@/lib/socialBlockMemory";
const URL = "http://localhost/api/plans";
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
async function createPlan() {
  const response = await CREATE(new Request(URL, { method: "POST", headers: { "idempotency-key": `plan-alert-${crypto.randomUUID()}` }, body: JSON.stringify({ title: "Friday near Bank", startTime: "2026-07-11T17:30:00.000Z", creatorName: "Karan", stops: [{ venueId: "venue-xjf3n0", venueName: "Ignored" }, { venueId: "venue-16pnwmm", venueName: "Ignored" }] }) }));
  const body = await response.json() as { plan: PlanState; memberToken: string; role: string };
  return { response, body };
}
async function finishPlanAlerts(): Promise<void> {
  const effects = planEffects.after.mock.calls.splice(0);
  for (const [task] of effects) await (typeof task === "function" ? task() : task);
}
beforeEach(() => {
  __resetPintDrops(); __resetMemoryPlans(); __resetPlanCollaboration(); __resetMemoryProfiles(); __resetMemoryPushTokens(); clearSocialMemoryBlocks(); planEffects.after.mockClear(); planEffects.send.mockClear();
});
describe("Plan start alerts", () => {
  it("alerts eligible crew on each start move, skips a repeat, and caps a Plan at five an hour", async () => {
    const { body } = await createPlan();
    const id = body.plan.plan.id;
    const host = __seedMemoryOwnedProfile("plan_host", "test-host");
    const guest = __seedMemoryOwnedProfile("plan_guest", "plan-guest-user");
    const muting = __seedMemoryOwnedProfile("muting_guest", "muting-guest-user");
    const blocked = __seedMemoryOwnedProfile("blocked_guest", "blocked-guest-user");
    __setMemoryPlanOwnerUserId(id, "test-host");
    for (const profile of [guest, muting, blocked]) {
      expect((await memoryPlanStore.join(id, profile.handle, { userId: profile.userId! })).ok).toBe(true);
    }
    setSocialMemoryBlock(blocked.id, host.id, true);
    setSocialMemoryMute(muting.id, host.id, true);
    for (const profile of [host, guest, muting, blocked]) {
      await memoryPushTokenStore.writePlanOwner(
        { token: profile.handle, platform: "web" }, profile.userId!, 1, profile.handle, undefined, 0,
      );
    }
    await memoryPushTokenStore.save({ token: "public-web-device", platform: "web" });

    let revision = 1;
    const update = async (venueIds: string[]) => {
      const response = await PATCH(new Request(`${URL}/${id}`, {
        method: "PATCH",
        headers: { authorization: `Bearer ${body.memberToken}` },
        body: JSON.stringify({ expectedRouteRevision: revision, stops: venueIds.map((venueId) => ({ venueId })) }),
      }), ctx(id));
      expect(response.status).toBe(200);
      revision += 1;
      return (await response.json() as PlanState).stops[0]!.venueName;
    };
    const sentBodies = () => planEffects.send.mock.calls.map(([tokens, payload]) => {
      expect(tokens).toEqual([guest.handle]);
      expect(payload).toMatchObject({ title: "@plan_host", data: { url: `/plan/${id}` } });
      return payload.body;
    });

    await update(["venue-xjf3n0", "venue-3h52h", "venue-16pnwmm"]);
    await finishPlanAlerts();
    expect(planEffects.send).not.toHaveBeenCalled();

    const b = await update(["venue-1f5ygjb", "venue-xjf3n0", "venue-3h52h"]);
    await finishPlanAlerts();
    const c = await update(["venue-3h52h", "venue-xjf3n0", "venue-1f5ygjb"]);
    await finishPlanAlerts();
    expect(b).not.toBe(c);
    expect(sentBodies()).toEqual(["Changed the start", "Changed the start"]);

    deferPlanEditNotice(id);
    await finishPlanAlerts();
    expect(planEffects.send).toHaveBeenCalledTimes(2);

    const later = [];
    for (const venueIds of [
      ["venue-xjf3n0", "venue-3h52h", "venue-1f5ygjb"],
      ["venue-1f5ygjb", "venue-3h52h", "venue-xjf3n0"],
      ["venue-3h52h", "venue-1f5ygjb", "venue-xjf3n0"],
      ["venue-16pnwmm", "venue-1f5ygjb", "venue-3h52h"],
    ]) {
      later.push(await update(venueIds));
      await finishPlanAlerts();
    }
    expect(sentBodies().slice(2)).toEqual(later.slice(0, 3).map(() => "Changed the start"));
  });

  it("releases a start claim when no member has a push target", async () => {
    const { body } = await createPlan();
    const id = body.plan.plan.id;
    __seedMemoryOwnedProfile("plan_host", "test-host");
    const guest = __seedMemoryOwnedProfile("plan_guest", "plan-guest-user");
    __setMemoryPlanOwnerUserId(id, "test-host");
    await memoryPlanStore.join(id, guest.handle, { userId: guest.userId! });

    for (const [index, venueId] of ["venue-1f5ygjb", "venue-3h52h", "venue-xjf3n0", "venue-16pnwmm", "venue-1f5ygjb"].entries()) {
      const response = await PATCH(new Request(`${URL}/${id}`, {
        method: "PATCH",
        headers: { authorization: `Bearer ${body.memberToken}` },
        body: JSON.stringify({ expectedRouteRevision: index + 1, stops: [{ venueId }] }),
      }), ctx(id));
      expect(response.status).toBe(200);
      await finishPlanAlerts();
    }
    expect(planEffects.send).not.toHaveBeenCalled();

    await memoryPushTokenStore.writePlanOwner({ token: guest.handle, platform: "web" }, guest.userId!, 1, guest.handle, undefined, 0);
    deferPlanEditNotice(id);
    await finishPlanAlerts();
    expect(planEffects.send).toHaveBeenCalledOnce();
    expect(planEffects.send.mock.calls[0]![0]).toEqual([guest.handle]);
  });

  it("releases a start claim when target lookup fails", async () => {
    const { body } = await createPlan();
    const id = body.plan.plan.id;
    __seedMemoryOwnedProfile("plan_host", "test-host");
    const guest = __seedMemoryOwnedProfile("plan_guest", "plan-guest-user");
    __setMemoryPlanOwnerUserId(id, "test-host");
    await memoryPlanStore.join(id, guest.handle, { userId: guest.userId! });
    await memoryPushTokenStore.writePlanOwner({ token: guest.handle, platform: "web" }, guest.userId!, 1, guest.handle, undefined, 0);
    const targetSpy = vi.spyOn(memoryPushTokenStore, "planTargets").mockRejectedValueOnce(new Error("lookup failed"));
    try {
      deferPlanEditNotice(id);
      await finishPlanAlerts();
      expect(planEffects.send).not.toHaveBeenCalled();
      deferPlanEditNotice(id);
      await finishPlanAlerts();
      expect(planEffects.send).toHaveBeenCalledOnce();
    } finally {
      targetSpy.mockRestore();
    }
  });

  it("releases a rate-limited start so it can be sent later", async () => {
    const { body } = await createPlan();
    const id = body.plan.plan.id;
    __seedMemoryOwnedProfile("plan_host", "test-host");
    const guest = __seedMemoryOwnedProfile("plan_guest", "plan-guest-user");
    __setMemoryPlanOwnerUserId(id, "test-host");
    await memoryPlanStore.join(id, guest.handle, { userId: guest.userId! });
    await memoryPushTokenStore.writePlanOwner({ token: guest.handle, platform: "web" }, guest.userId!, 1, guest.handle, undefined, 0);
    const venues = ["venue-1f5ygjb", "venue-3h52h", "venue-xjf3n0", "venue-16pnwmm", "venue-1f5ygjb", "venue-3h52h"];
    for (const [index, venueId] of venues.entries()) {
      const response = await PATCH(new Request(`${URL}/${id}`, {
        method: "PATCH", headers: { authorization: `Bearer ${body.memberToken}` },
        body: JSON.stringify({ expectedRouteRevision: index + 1, stops: [{ venueId }] }),
      }), ctx(id));
      expect(response.status).toBe(200);
      await finishPlanAlerts();
    }
    expect(planEffects.send).toHaveBeenCalledTimes(5);
    __resetPintDrops();
    deferPlanEditNotice(id);
    await finishPlanAlerts();
    expect(planEffects.send).toHaveBeenCalledTimes(6);
  });

  it("drops a claimed start alert when the start changes before delivery", async () => {
    const { body } = await createPlan();
    const id = body.plan.plan.id;
    __seedMemoryOwnedProfile("plan_host", "test-host");
    const guest = __seedMemoryOwnedProfile("plan_guest", "plan-guest-user");
    __setMemoryPlanOwnerUserId(id, "test-host");
    await memoryPlanStore.join(id, guest.handle, { userId: guest.userId! });
    await memoryPushTokenStore.writePlanOwner({ token: guest.handle, platform: "web" }, guest.userId!, 1, guest.handle, undefined, 0);

    const readTargets = memoryPushTokenStore.planTargets.bind(memoryPushTokenStore);
    const targetSpy = vi.spyOn(memoryPushTokenStore, "planTargets").mockImplementationOnce(async (...args) => {
      const targets = await readTargets(...args);
      const result = await memoryPlanStore.update(id, body.memberToken, {
        expectedRouteRevision: 2,
        stops: [{ venueId: "venue-3h52h", venueName: "The Elephant Inn", position: 0 }],
      });
      expect(result.ok).toBe(true);
      return targets;
    });
    try {
      const response = await PATCH(new Request(`${URL}/${id}`, {
        method: "PATCH",
        headers: { authorization: `Bearer ${body.memberToken}` },
        body: JSON.stringify({ expectedRouteRevision: 1, stops: [{ venueId: "venue-1f5ygjb" }] }),
      }), ctx(id));
      expect(response.status).toBe(200);
      await finishPlanAlerts();
      expect(planEffects.send).not.toHaveBeenCalled();
      const restored = await memoryPlanStore.update(id, body.memberToken, {
        expectedRouteRevision: 3,
        stops: [{ venueId: "venue-1f5ygjb", venueName: "Restored pub", position: 0 }],
      });
      expect(restored.ok).toBe(true);
      deferPlanEditNotice(id);
      await finishPlanAlerts();
      expect(planEffects.send).toHaveBeenCalledOnce();
      expect(planEffects.send.mock.calls[0]![1].body).toBe("Changed the start");
    } finally {
      targetSpy.mockRestore();
    }
  });

  it("alerts a start move between two pubs that share a name", async () => {
    const { body } = await createPlan();
    const id = body.plan.plan.id;
    __seedMemoryOwnedProfile("plan_host", "test-host");
    const guest = __seedMemoryOwnedProfile("plan_guest", "plan-guest-user");
    __setMemoryPlanOwnerUserId(id, "test-host");
    expect((await memoryPlanStore.join(id, guest.handle, { userId: guest.userId! })).ok).toBe(true);
    await memoryPushTokenStore.writePlanOwner(
      { token: guest.handle, platform: "web" }, guest.userId!, 1, guest.handle, undefined, 0,
    );

    let revision = 1;
    const moveStartTo = async (venueId: string) => {
      const response = await PATCH(new Request(`${URL}/${id}`, {
        method: "PATCH",
        headers: { authorization: `Bearer ${body.memberToken}` },
        body: JSON.stringify({ expectedRouteRevision: revision, stops: [venueId, "venue-xjf3n0", "venue-3h52h"].map((stop) => ({ venueId: stop })) }),
      }), ctx(id));
      expect(response.status).toBe(200);
      revision += 1;
      await finishPlanAlerts();
    };

    await moveStartTo("venue-1g0tt6c");
    await moveStartTo("venue-sd46gn");
    expect(planEffects.send.mock.calls.map(([, payload]) => payload.body)).toEqual([
      "Changed the start",
      "Changed the start",
    ]);
  });

  it.each([
    ["signed out", null],
    ["without a handle", "test-host"],
  ] as const)("alerts a guest without a handle when a host %s moves the start pub", async (_host, hostUserId) => {
    const { body } = await createPlan();
    const id = body.plan.plan.id;
    if (hostUserId) __setMemoryPlanOwnerUserId(id, hostUserId);
    expect((await memoryPlanStore.join(id, "Sam", { userId: "plan-guest-user" })).ok).toBe(true);
    for (const account of [hostUserId, "plan-guest-user"]) {
      if (!account) continue;
      await memoryPushTokenStore.writePlanOwner(
        { token: `${account}-web`, platform: "web" }, account, 1, `${account}-session`, undefined, 0,
      );
    }

    const response = await PATCH(new Request(`${URL}/${id}`, {
      method: "PATCH",
      headers: { authorization: `Bearer ${body.memberToken}` },
      body: JSON.stringify({ expectedRouteRevision: 1, stops: ["venue-1f5ygjb", "venue-xjf3n0", "venue-3h52h"].map((venueId) => ({ venueId })) }),
    }), ctx(id));
    expect(response.status).toBe(200);
    await finishPlanAlerts();
    expect(planEffects.send.mock.calls.map(([tokens]) => tokens)).toEqual([["plan-guest-user-web"]]);
    expect(planEffects.send.mock.calls[0]![1]).toMatchObject({ title: "Friday near Bank", body: "Changed the start" });
  });

  it("alerts the crew once when the host confirms the shortlist pub and time", async () => {
    const venue = { venueId: "venue-xjf3n0", venueName: "Arnos Arms" };
    const saved = await memoryPlanStore.create({
      title: "Pub vote",
      startTime: new Date(Date.now() + 60 * 60_000).toISOString(),
      creatorName: "Host",
      stops: [venue],
    }, { shortlist: { options: [{ ...venue, lat: 51.6, lng: -0.1, listedPint: null, reasons: [] }], requestHash: "shortlist-alert" } });
    if (!saved.ok) throw new Error("Could not create the shortlist");
    const id = saved.plan.plan.id;
    __seedMemoryOwnedProfile("plan_host", "test-host");
    const guest = __seedMemoryOwnedProfile("plan_guest", "plan-guest-user");
    __setMemoryPlanOwnerUserId(id, "test-host");
    expect((await memoryPlanStore.join(id, guest.handle, { userId: guest.userId! })).ok).toBe(true);
    await memoryPushTokenStore.writePlanOwner(
      { token: "plan-guest-web", platform: "web" }, guest.userId!, 1, "plan-guest-session", undefined, 0,
    );
    const startTime = new Date(Date.now() + 2 * 60 * 60_000).toISOString();
    const confirm = () => CONFIRM_SHORTLIST(new Request(`${URL}/${id}/shortlist`, {
      method: "POST",
      headers: { authorization: `Bearer ${saved.memberToken}` },
      body: JSON.stringify({ venueId: venue.venueId, startTime }),
    }), ctx(id));

    expect(await (await confirm()).json()).toMatchObject({ changed: true, shortlist: { confirmed: { startTime } } });
    await finishPlanAlerts();
    expect(planEffects.send.mock.calls.map(([tokens]) => tokens)).toEqual([["plan-guest-web"]]);
    expect(await (await confirm()).json()).toMatchObject({ changed: false });
    await finishPlanAlerts();
    expect(planEffects.send).toHaveBeenCalledTimes(1);
  });

});
