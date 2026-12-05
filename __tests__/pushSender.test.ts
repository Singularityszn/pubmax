import { beforeEach, describe, expect, it, vi } from "vitest";

import { BRIEFING_PUSH_URL } from "@/lib/briefingArrival";
import type { PerTokenResult, PushProvider } from "@/lib/pushProvider";
import type { PushPlatform } from "@/lib/pushTokenStore";

// Drive the fan-out with a controllable provider pinned at the selection seam
// (the house pattern: mock the boundary, keep everything else real). The real
// process-memory token store is used — Supabase env is stripped in
// vitest.setup.ts — so token pruning is asserted against actual store state.
const { sendMock, selectPlatformMock } = vi.hoisted(() => {
  const send = vi.fn<PushProvider["send"]>(async (tokens) =>
    tokens.map((token) => ({ token, status: "sent" }) as PerTokenResult),
  );
  return {
    sendMock: send,
    selectPlatformMock: vi.fn((platform: PushPlatform) => {
      void platform;
      return { send };
    }),
  };
});

vi.mock("@/lib/pushProvider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pushProvider")>();
  return { ...actual, selectPushProvider: selectPlatformMock };
});

import {
  broadcastNightSignalLive,
  broadcastDailyBrief,
  maybeBroadcastNightSignalLive,
  notifyPlanUpdate,
  notifyAccount,
  notifyHostRsvpPush,
  __resetNightSignalBroadcasts,
} from "@/lib/pushSender";
import {
  memoryPushTokenStore,
  __listMemoryPushTokens,
  __resetMemoryPushTokens,
} from "@/lib/pushTokenStore";
import { encodeWebPushSubscription } from "@/lib/webPushSubscription";
import { memoryMessageNotificationStore } from "@/lib/messageNotificationStore";
// The durable broadcast claim uses the real in-memory limiter (Supabase is
// unconfigured in tests) — reset its bucket state between cases so a version
// key never leaks across tests.
import { __resetPintDrops } from "@/lib/pintDrops";
import { memoryPlanStore, __resetMemoryPlans, __setMemoryPlanOwnerUserId, removeMemoryPlanInviteRsvpMember } from "@/lib/planStore";
import { defined } from "@/__tests__/helpers/defined";

async function seed(...tokens: string[]): Promise<void> {
  for (const token of tokens) await memoryPushTokenStore.save({ token, platform: "ios" });
}

beforeEach(() => {
  __resetMemoryPushTokens();
  __resetMemoryPlans();
  __resetNightSignalBroadcasts();
  __resetPintDrops();
  sendMock.mockReset();
  selectPlatformMock.mockClear();
  sendMock.mockImplementation(async (tokens) =>
    tokens.map((token) => ({ token, status: "sent" }) as PerTokenResult),
  );
});

const HIGHLIGHT = { id: "sig-1", title: "The Anchor", body: "Late licence tonight", entityId: "venue-anchor" };

describe("broadcastNightSignalLive", () => {
  it("routes iOS, Android, and web registrations by their stored platform", async () => {
    await memoryPushTokenStore.save({ token: "ios-token", platform: "ios" });
    await memoryPushTokenStore.save({ token: "android-token", platform: "android" });
    const webToken = encodeWebPushSubscription({
      endpoint: "https://updates.push.services.mozilla.com/wpush/v2/mixed",
      expirationTime: null,
      keys: { p256dh: "A".repeat(87), auth: "B".repeat(22) },
    })!;
    await memoryPushTokenStore.save({ token: webToken, platform: "web" });

    const summary = await broadcastNightSignalLive([HIGHLIGHT]);

    expect(selectPlatformMock.mock.calls.map(([platform]) => platform)).toEqual([
      "ios",
      "android",
      "web",
    ]);
    expect(sendMock.mock.calls.map(([tokens]) => tokens)).toEqual([
      ["ios-token"],
      ["android-token"],
      [webToken],
    ]);
    expect(summary.results.map((result) => result.token)).toEqual([
      "ios-token",
      "android-token",
      webToken,
    ]);
    expect(summary).toMatchObject({ targeted: 3, sent: 3, errors: 0 });
  });

  it("prunes an unregistered Android token without removing other platforms", async () => {
    await memoryPushTokenStore.save({ token: "ios-good", platform: "ios" });
    await memoryPushTokenStore.save({ token: "android-gone", platform: "android" });
    sendMock.mockImplementation(async (tokens) => tokens.map((token) => token === "android-gone"
      ? { token, status: "invalid", reason: "fcm_unregistered" }
      : { token, status: "sent" }));

    const summary = await broadcastNightSignalLive([HIGHLIGHT]);

    expect(summary).toMatchObject({ targeted: 2, sent: 1, pruned: 1, errors: 0 });
    expect(__listMemoryPushTokens().map((registration) => registration.token)).toEqual(["ios-good"]);
  });

  it("contains a provider-level failure to its platform group", async () => {
    await memoryPushTokenStore.save({ token: "ios-good", platform: "ios" });
    await memoryPushTokenStore.save({ token: "android-retry", platform: "android" });
    sendMock.mockImplementation(async (tokens) => {
      if (tokens[0] === "android-retry") throw new Error("Firebase unavailable");
      return tokens.map((token) => ({ token, status: "sent" }));
    });

    const summary = await broadcastNightSignalLive([HIGHLIGHT]);

    expect(summary).toMatchObject({ targeted: 2, sent: 1, pruned: 0, errors: 1 });
    expect(summary.results).toEqual([
      { token: "ios-good", status: "sent" },
      { token: "android-retry", status: "error", reason: "android_provider_threw" },
    ]);
    expect(__listMemoryPushTokens().map((registration) => registration.token)).toEqual([
      "ios-good",
      "android-retry",
    ]);
  });

  it("fans out to every registered token and summarises sends", async () => {
    await seed("tok-a", "tok-b", "tok-c");
    const summary = await broadcastNightSignalLive([HIGHLIGHT]);
    expect(sendMock).toHaveBeenCalledTimes(1);
    const [tokens, payload] = defined(sendMock.mock.calls[0]);
    expect(tokens).toEqual(["tok-a", "tok-b", "tok-c"]);
    expect(payload.data).toMatchObject({ kind: "night_signal_live", entityId: "venue-anchor" });
    expect(summary).toMatchObject({ targeted: 3, sent: 3, skipped: 0, pruned: 0, errors: 0 });
  });

  it("summarises mixed per-token results and prunes invalid tokens", async () => {
    await seed("good", "stale", "flaky");
    sendMock.mockResolvedValueOnce([
      { token: "good", status: "sent" },
      { token: "stale", status: "invalid", reason: "BadDeviceToken" },
      { token: "flaky", status: "error", reason: "503" },
    ]);
    const summary = await broadcastNightSignalLive([HIGHLIGHT]);
    expect(summary).toMatchObject({ targeted: 3, sent: 1, pruned: 1, errors: 1 });
    // The invalid token is removed; valid + errored tokens survive for retry.
    expect(__listMemoryPushTokens().map((t) => t.token).sort()).toEqual(["flaky", "good"]);
  });

  it("does nothing when there are no highlights", async () => {
    await seed("tok-a");
    const summary = await broadcastNightSignalLive([]);
    expect(sendMock).not.toHaveBeenCalled();
    expect(summary.targeted).toBe(0);
  });

  it("does nothing when there are no tokens", async () => {
    const summary = await broadcastNightSignalLive([HIGHLIGHT]);
    expect(sendMock).not.toHaveBeenCalled();
    expect(summary.targeted).toBe(0);
  });

  it("builds a multi-signal title/body summary", async () => {
    await seed("tok-a");
    await broadcastNightSignalLive([HIGHLIGHT, { ...HIGHLIGHT, id: "sig-2" }]);
    const [, payload] = defined(sendMock.mock.calls[0]);
    expect(payload.title).toBe("2 updates for tonight");
    expect(payload.body).toContain("+ 1 more");
  });

  it("surfaces a provider throw as an all-error summary without rejecting", async () => {
    await seed("tok-a", "tok-b");
    sendMock.mockRejectedValueOnce(new Error("network down"));
    const summary = await broadcastNightSignalLive([HIGHLIGHT]);
    expect(summary).toMatchObject({ targeted: 2, sent: 0, errors: 2 });
  });
});

describe("maybeBroadcastNightSignalLive", () => {
  it("broadcasts once per snapshot version, then no-ops for the same version", async () => {
    await seed("tok-a");
    const first = await maybeBroadcastNightSignalLive("2026-07-17T00:00:00.000Z", [HIGHLIGHT]);
    const second = await maybeBroadcastNightSignalLive("2026-07-17T00:00:00.000Z", [HIGHLIGHT]);
    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(first.sent).toBe(1);
    expect(second.targeted).toBe(0);
  });

  it("broadcasts again when the snapshot version changes", async () => {
    await seed("tok-a");
    await maybeBroadcastNightSignalLive("v1", [HIGHLIGHT]);
    await maybeBroadcastNightSignalLive("v2", [HIGHLIGHT]);
    expect(sendMock).toHaveBeenCalledTimes(2);
  });

  it("broadcasts exactly once across fresh instances — the durable claim, not the per-instance Set, is the authority", async () => {
    await seed("tok-a");
    const version = "2026-07-17T09:00:00.000Z";

    // Instance A: wins the durable claim and sends.
    const a = await maybeBroadcastNightSignalLive(version, [HIGHLIGHT]);

    // Simulate a cold start / a second serverless instance: the per-instance
    // dedup Set is empty again. If the Set were the authority this would send a
    // duplicate — the durable claim must stop it.
    __resetNightSignalBroadcasts();

    const b = await maybeBroadcastNightSignalLive(version, [HIGHLIGHT]);

    expect(sendMock).toHaveBeenCalledTimes(1);
    expect(a.sent).toBe(1);
    expect(b.targeted).toBe(0);
  });

  it("collapses concurrent instances of the same version to one send", async () => {
    await seed("tok-a", "tok-b");
    const version = "2026-07-17T10:00:00.000Z";

    // Two callers race on the same version. The durable claim is atomic, so
    // exactly one wins — regardless of scheduling.
    const [x, y] = await Promise.all([
      (async () => {
        __resetNightSignalBroadcasts();
        return maybeBroadcastNightSignalLive(version, [HIGHLIGHT]);
      })(),
      (async () => {
        __resetNightSignalBroadcasts();
        return maybeBroadcastNightSignalLive(version, [HIGHLIGHT]);
      })(),
    ]);

    expect(sendMock).toHaveBeenCalledTimes(1);
    const winners = [x, y].filter((s) => s.targeted > 0);
    expect(winners).toHaveLength(1);
  });
});

describe("broadcastDailyBrief", () => {
  it("targets explicit web subscriptions only and deep-links to the brief's own landing", async () => {
    await seed("native-token");
    const webToken = encodeWebPushSubscription({
      endpoint: "https://updates.push.services.mozilla.com/wpush/v2/daily",
      expirationTime: null,
      keys: { p256dh: "A".repeat(87), auth: "B".repeat(22) },
    })!;
    await memoryPushTokenStore.save({ token: webToken, platform: "web" });

    const summary = await broadcastDailyBrief({
      weatherLine: "Warm and dry. Beer garden weather.",
      topPickTitle: "Pub quiz",
      topPickPlace: "The Anchor",
    });

    expect(sendMock).toHaveBeenCalledWith([webToken], expect.objectContaining({
      title: "Today in London",
      body: "Warm and dry. Beer garden weather. Tonight: Pub quiz at The Anchor.",
      // BRIEFING_PUSH_URL, not a bare "/today": the marker is what lets
      // `briefing_opened` mean the brief was reached from the brief
      // (lib/briefingArrival.ts). A sender that dropped it would leave that
      // event reading zero forever with nothing saying so.
      data: { kind: "daily_brief", url: BRIEFING_PUSH_URL },
    }));
    expect(BRIEFING_PUSH_URL).toBe("/today?from=brief");
    expect(summary).toMatchObject({ targeted: 1, sent: 1 });
  });
});

describe("notifyPlanUpdate with no linked members", () => {
  it("does not send a Plan update to public registrations", async () => {
    await seed("tok-a", "tok-b");
    const summary = await notifyPlanUpdate({
      planId: "plan-1",
      reason: "proposal_accepted",
      title: "Plan updated",
      body: "A new route was accepted.",
    });
    expect(sendMock).not.toHaveBeenCalled();
    expect(summary.targeted).toBe(0);
  });
});


it("sends Plan updates only to opted-in current members", async () => {
  const created = await memoryPlanStore.create({ title: "Fake Plan", startTime: new Date(Date.now() + 3600000).toISOString(), creatorName: "Host", stops: [{ venueId: "fake-pub", venueName: "Fake pub", position: 0 }] });
  if (!created.ok) throw new Error("Plan setup failed");
  const id = created.plan.plan.id;
  __setMemoryPlanOwnerUserId(id, "fake-host");
  const guest = await memoryPlanStore.join(id, "Guest", { userId: "fake-guest", collaborationAuthorized: true });
  if (!guest.ok) throw new Error("Guest setup failed");
  await memoryPushTokenStore.writePlanOwner({ token: "fake-host-device", platform: "ios" }, "fake-host", 1, undefined, undefined, 0);
  await memoryPushTokenStore.writePlanOwner({ token: "fake-guest-device", platform: "ios" }, "fake-guest", 1, undefined, undefined, 0);
  await memoryPushTokenStore.writePlanOwner({ token: "fake-other-device", platform: "ios" }, "fake-other", 1, undefined, undefined, 0);
  await seed("fake-public-device");
  const payload = { planId: id, reason: "proposal_accepted" as const, title: "Plan", body: "Updated" };
  expect((await notifyPlanUpdate(payload)).targeted).toBe(2);
  expect(sendMock.mock.calls[0]?.[0]).toEqual(["fake-host-device", "fake-guest-device"]);
  expect(sendMock.mock.calls[0]?.[1]).toMatchObject({ title: "Plan update", body: "Open your Plans to see what changed." });
  const guestSeat = guest.plan.crew.find(member => member.name === "Guest");
  if (!guestSeat) throw new Error("Guest seat missing");
  removeMemoryPlanInviteRsvpMember(id, guestSeat.id);
  sendMock.mockClear();
  expect((await notifyPlanUpdate(payload)).targeted).toBe(1);
  expect(sendMock.mock.calls[0]?.[0]).toEqual(["fake-host-device"]);
  sendMock.mockResolvedValueOnce([{ token: "fake-host-device", status: "invalid", reason: "BadDeviceToken" }]);
  expect((await notifyPlanUpdate(payload)).pruned).toBe(1);
  expect((await notifyPlanUpdate(payload)).targeted).toBe(0);
});

it("skips a member who turned Plan alerts off in a proposal decision push", async () => {
  const created = await memoryPlanStore.create({ title: "Fake Plan", startTime: new Date(Date.now() + 3600000).toISOString(), creatorName: "Host", stops: [{ venueId: "fake-pub", venueName: "Fake pub", position: 0 }] });
  if (!created.ok) throw new Error("Plan setup failed");
  const id = created.plan.plan.id;
  __setMemoryPlanOwnerUserId(id, "decision-host");
  const guest = await memoryPlanStore.join(id, "Guest", { userId: "decision-guest", collaborationAuthorized: true });
  if (!guest.ok) throw new Error("Guest setup failed");
  await memoryPushTokenStore.writePlanOwner({ token: "decision-host-device", platform: "ios" }, "decision-host", 1, undefined, undefined, 0);
  await memoryPushTokenStore.writePlanOwner({ token: "decision-guest-device", platform: "ios" }, "decision-guest", 1, undefined, undefined, 0);
  await memoryMessageNotificationStore.savePreferences("decision-host", { enabled: true, preview: false });
  await memoryMessageNotificationStore.saveToken("decision-host", "ios:dec1510abc", "10000000-0000-4000-8000-000000000009", 1);
  await memoryMessageNotificationStore.setPlanAlertsOff("decision-guest", true);
  try {
    expect((await notifyPlanUpdate({ planId: id, reason: "proposal_rejected", title: "Plan", body: "Updated" })).targeted).toBe(1);
    expect(sendMock.mock.calls[0]?.[0]).toEqual(["decision-host-device"]);
  } finally {
    await memoryMessageNotificationStore.setPlanAlertsOff("decision-guest", false);
  }
});

it("delivers a proposal decision through the migration 0282 read before 0298 is applied", async () => {
  const created = await memoryPlanStore.create({ title: "Fake Plan", startTime: new Date(Date.now() + 3600000).toISOString(), creatorName: "Host", stops: [{ venueId: "fake-pub", venueName: "Fake pub", position: 0 }] });
  if (!created.ok) throw new Error("Plan setup failed");
  const id = created.plan.plan.id;
  __setMemoryPlanOwnerUserId(id, "legacy-host");
  const guest = await memoryPlanStore.join(id, "Guest", { userId: "legacy-guest", collaborationAuthorized: true });
  if (!guest.ok) throw new Error("Guest setup failed");
  await memoryPushTokenStore.writePlanOwner({ token: "legacy-host-device", platform: "ios" }, "legacy-host", 1, undefined, undefined, 0);
  await memoryPushTokenStore.writePlanOwner({ token: "legacy-guest-device", platform: "ios" }, "legacy-guest", 1, undefined, undefined, 0);
  const read = memoryPushTokenStore.planTargets;
  const targets = vi.spyOn(memoryPushTokenStore, "planTargets").mockImplementation(async (planId, userIds) => {
    if (userIds) throw { code: "PGRST202", message: "Could not find the function public.plan_push_permitted_targets" };
    return read(planId);
  });
  const decision = { planId: id, reason: "proposal_accepted" as const, title: "Plan", body: "Updated" };
  try {
    expect((await notifyPlanUpdate(decision)).targeted).toBe(2);
    expect(sendMock.mock.calls[0]?.[0]).toEqual(["legacy-host-device", "legacy-guest-device"]);
    await expect(notifyPlanUpdate({ ...decision, reason: "start_changed" }, async ids => ids)).rejects.toMatchObject({ code: "PGRST202" });
    await memoryMessageNotificationStore.setPlanAlertsOff("legacy-guest", true);
    await expect(notifyPlanUpdate(decision)).rejects.toMatchObject({ code: "PGRST202" });
  } finally {
    targets.mockRestore();
    await memoryMessageNotificationStore.setPlanAlertsOff("legacy-guest", false);
  }
});

it("reaches only Plan alert devices before the opt-out exists, and nobody when its read fails", async () => {
  const created = await memoryPlanStore.create({ title: "Plan", startTime: new Date(Date.now() + 3600000).toISOString(), creatorName: "Host", stops: [{ venueId: "pub", venueName: "Pub", position: 0 }] });
  if (!created.ok) throw new Error("Plan setup failed");
  const id = created.plan.plan.id;
  __setMemoryPlanOwnerUserId(id, "unread-host");
  const joined = await memoryPlanStore.join(id, "Guest", { userId: "unread-guest", collaborationAuthorized: true });
  if (!joined.ok) throw new Error("Guest setup failed");
  await memoryPushTokenStore.writePlanOwner({ token: "unread-plan-device", platform: "android" }, "unread-guest", 1, undefined, undefined, 0);
  await memoryMessageNotificationStore.savePreferences("unread-guest", { enabled: true, preview: false });
  await memoryMessageNotificationStore.saveToken("unread-guest", "ios:0bad1", "10000000-0000-4000-8000-000000000008", 1);
  const change = { planId: id, reason: "start_changed" as const, title: "Host", body: "Start moved" };
  const optOuts = vi.spyOn(memoryMessageNotificationStore, "planAlertOptOuts");
  try {
    optOuts.mockResolvedValueOnce(null);
    sendMock.mockClear();
    expect((await notifyPlanUpdate(change, async ids => ids)).targeted).toBe(1);
    expect(sendMock.mock.calls[0]?.[0]).toEqual(["unread-plan-device"]);
    optOuts.mockRejectedValueOnce(new Error("preferences unavailable"));
    sendMock.mockClear();
    expect((await notifyPlanUpdate(change, async ids => ids)).targeted).toBe(0);
    expect(sendMock).not.toHaveBeenCalled();
  } finally {
    optOuts.mockRestore();
  }
});

it("reads the Plan alert opt-out once for a whole Plan", async () => {
  const created = await memoryPlanStore.create({ title: "Plan", startTime: new Date(Date.now() + 3600000).toISOString(), creatorName: "Host", stops: [{ venueId: "pub", venueName: "Pub", position: 0 }] });
  if (!created.ok) throw new Error("Plan setup failed");
  const id = created.plan.plan.id;
  __setMemoryPlanOwnerUserId(id, "batch-host");
  const members = ["batch-a", "batch-b", "batch-off"];
  for (const [index, userId] of members.entries()) {
    const joined = await memoryPlanStore.join(id, userId, { userId, collaborationAuthorized: true });
    if (!joined.ok) throw new Error("Guest setup failed");
    await memoryMessageNotificationStore.savePreferences(userId, { enabled: true, preview: false });
    await memoryMessageNotificationStore.saveToken(userId, `ios:ba7c${index}`, "10000000-0000-4000-8000-000000000009", 1);
  }
  await memoryMessageNotificationStore.setPlanAlertsOff("batch-off", true);
  const reads: string[] = [];
  const store = memoryMessageNotificationStore as unknown as Record<string, (...args: unknown[]) => unknown>;
  const spies = Object.keys(store).filter(name => name.startsWith("planAlert")).map(name => {
    const original = store[name]!;
    return vi.spyOn(store, name).mockImplementation(function (this: unknown, ...args: unknown[]) {
      reads.push(name);
      return original.apply(this, args);
    });
  });
  try {
    const result = await notifyPlanUpdate({ planId: id, reason: "start_changed", title: "Host", body: "Start moved" }, async ids => ids);
    expect(result.targeted).toBe(2);
    expect(sendMock.mock.calls[0]?.[0]).toEqual(["ba7c0", "ba7c1"]);
    expect(reads).toHaveLength(1);
  } finally {
    spies.forEach(spy => spy.mockRestore());
    await memoryMessageNotificationStore.setPlanAlertsOff("batch-off", false);
  }
});

it("excludes removed and blocked members from a start-change push", async () => {
  const created = await memoryPlanStore.create({ title: "Plan", startTime: new Date(Date.now() + 3600000).toISOString(), creatorName: "Host", stops: [{ venueId: "pub", venueName: "Pub", position: 0 }] });
  if (!created.ok) throw new Error("Plan setup failed");
  const id = created.plan.plan.id;
  __setMemoryPlanOwnerUserId(id, "host");
  let removedSeat = "";
  for (const userId of ["removed", "blocked", "allowed"]) {
    const joined = await memoryPlanStore.join(id, userId, { userId, collaborationAuthorized: true });
    if (!joined.ok) throw new Error("Guest setup failed");
    if (userId === "removed") removedSeat = joined.plan.crew.find(member => member.name === userId)!.id;
    await memoryPushTokenStore.writePlanOwner({ token: `${userId}-device`, platform: "ios" }, userId, 1, undefined, undefined, 0);
  }
  const currentTargets = vi.spyOn(memoryPushTokenStore, "planTargets");
  try {
    const result = await notifyPlanUpdate(
      { planId: id, reason: "start_changed", title: "Host", body: "Start moved" },
      async () => {
        removeMemoryPlanInviteRsvpMember(id, removedSeat);
        return ["removed", "allowed"];
      },
    );
    expect(result.targeted).toBe(1);
    expect(sendMock.mock.calls[0]?.[0]).toEqual(["allowed-device"]);
  } finally {
    currentTargets.mockRestore();
  }
});

describe("notifyHostRsvpPush", () => {
  it("sends one push per window, to the host's opted-in browsers and phones only", async () => {
    const web = (name: string) => encodeWebPushSubscription({
      endpoint: `https://updates.push.services.mozilla.com/wpush/v2/${name}`,
      expirationTime: null,
      keys: { p256dh: "A".repeat(87), auth: "B".repeat(22) },
    })!;
    for (const [token, platform, userId] of [
      [web("host"), "web", "host"],
      [web("guest"), "web", "guest"],
      ["native-host", "ios", "host"],
    ] as const) {
      await memoryPushTokenStore.writePlanOwner({ token, platform }, userId, 1, undefined, undefined, 0);
    }
    await memoryPushTokenStore.save({ token: web("public"), platform: "web" });

    const notify = () => notifyHostRsvpPush("host", "plan:one", "/plan/one", "Friday crawl");
    expect(await notify()).toMatchObject({ targeted: 2, sent: 2 });
    expect(await notify()).toMatchObject({ targeted: 0 });
    expect(sendMock).toHaveBeenCalledTimes(2);
    expect(sendMock).toHaveBeenCalledWith([web("host")], expect.objectContaining({
      title: "New RSVP",
      data: { kind: "host_rsvp", url: "/plan/one" },
    }));
    expect(sendMock).toHaveBeenCalledWith(["native-host"], {
      title: "Friday crawl",
      body: "New RSVP",
      threadId: "host-rsvp:plan:one",
      data: { kind: "host_rsvp", url: "/plan/one" },
    });
  });
});

  it("reserves an alert only when a target exists, then sends each device its own copy", async () => {
    const reserve = vi.fn(async () => true);
    const payloads = {
      web: { title: "Join request", body: "Open your crawl" },
      native: { title: "@crew_host", body: "Join request" },
    };
    expect((await notifyAccount("crew-user", payloads, reserve)).targeted).toBe(0);
    expect(reserve).not.toHaveBeenCalled();
    await memoryPushTokenStore.writePlanOwner({ token: "native", platform: "ios" }, "crew-user", 1, undefined, undefined, 0);
    await memoryPushTokenStore.writePlanOwner({ token: "web", platform: "web" }, "crew-user", 1, undefined, undefined, 0);
    expect((await notifyAccount("crew-user", payloads, reserve)).targeted).toBe(2);
    expect(reserve).toHaveBeenCalledOnce();
    expect(sendMock).toHaveBeenCalledWith(["web"], payloads.web);
    expect(sendMock).toHaveBeenCalledWith(["native"], payloads.native);
  });

describe("social alert targets", () => {
  const session = "10000000-0000-4000-8000-000000000009";
  const payloads = {
    web: { title: "Join request", body: "Open your crawl" },
    native: { title: "@crew_host", body: "Join request" },
  };
  async function bindMessagePhone(userId: string, token: string, enabled = true) {
    await memoryMessageNotificationStore.savePreferences(userId, { enabled, preview: false });
    await memoryMessageNotificationStore.saveToken(userId, `ios:${token}`, session, 1);
  }

  it("reaches a phone bound only for message alerts", async () => {
    await bindMessagePhone("social-message-only", "a1b2c3");
    expect((await notifyAccount("social-message-only", payloads)).targeted).toBe(1);
    expect(sendMock).toHaveBeenCalledExactlyOnceWith(["a1b2c3"], payloads.native);
  });

  it("sends one alert to a phone bound in both registries", async () => {
    await bindMessagePhone("social-both", "d4e5f6");
    await memoryPushTokenStore.writePlanOwner({ token: "d4e5f6", platform: "ios" }, "social-both", 1, undefined, undefined, 0);
    expect((await notifyAccount("social-both", payloads)).targeted).toBe(1);
    expect(sendMock).toHaveBeenCalledExactlyOnceWith(["d4e5f6"], payloads.native);
  });

  it("sends one alert to an iPhone whose registries store its token in different cases", async () => {
    await bindMessagePhone("social-case", "abcdef0123");
    await memoryPushTokenStore.writePlanOwner({ token: "ABCDEF0123", platform: "ios" }, "social-case", 1, undefined, undefined, 0);
    expect((await notifyAccount("social-case", payloads)).targeted).toBe(1);
    expect(sendMock).toHaveBeenCalledOnce();
    const [tokens] = defined(sendMock.mock.calls[0]);
    expect(tokens).toHaveLength(1);
    expect(tokens[0]).toMatch(/^[0-9a-f]+$/i);
    expect(tokens[0]!.toLowerCase()).toBe("abcdef0123");
  });

  it("skips message-bound phones after Plan alerts are turned off, and when message alerts are off", async () => {
    await bindMessagePhone("social-opted-out", "abc123");
    await memoryPushTokenStore.writePlanOwner({ token: "abc123", platform: "ios" }, "social-opted-out", 1, undefined, undefined, 0);
    await memoryMessageNotificationStore.setPlanAlertsOff("social-opted-out", true);
    expect((await notifyAccount("social-opted-out", payloads)).targeted).toBe(0);
    await memoryMessageNotificationStore.setPlanAlertsOff("social-opted-out", false);
    expect((await notifyAccount("social-opted-out", payloads)).targeted).toBe(1);
    await bindMessagePhone("social-alerts-off", "def456", false);
    expect((await notifyAccount("social-alerts-off", payloads)).targeted).toBe(0);
  });
});

it("prunes an invalid message token from both registries", async () => {
  const user = "prune-message";
  const session = "10000000-0000-4000-8000-000000000009";
  await memoryMessageNotificationStore.savePreferences(user, { enabled: true, preview: false });
  await memoryMessageNotificationStore.saveToken(user, "ios:abcdef", session, 1);
  await memoryPushTokenStore.writePlanOwner({ token: "abcdef", platform: "ios" }, user, 1, undefined, undefined, 0);
  sendMock.mockResolvedValueOnce([{ token: "abcdef", status: "invalid", reason: "BadDeviceToken" }]);
  const payload = { title: "Crew", body: "Invite" };
  expect((await notifyAccount(user, { web: payload, native: payload })).pruned).toBe(1);
  expect(await memoryMessageNotificationStore.tokens(user)).toEqual([]);
  expect(await memoryPushTokenStore.accountTargets([user])).toEqual([]);
});

it("does not send a start change to a member removed during recipient selection", async () => {
  const created = await memoryPlanStore.create({ title: "Plan", startTime: new Date(Date.now() + 3600000).toISOString(), creatorName: "Host", stops: [{ venueId: "pub", venueName: "Pub", position: 0 }] });
  if (!created.ok) throw new Error("Plan setup failed");
  const id = created.plan.plan.id;
  const joined = await memoryPlanStore.join(id, "Guest", { userId: "removed-message-user", collaborationAuthorized: true });
  if (!joined.ok) throw new Error("Guest setup failed");
  const seat = joined.plan.crew.find(member => member.name === "Guest")!;
  await memoryMessageNotificationStore.savePreferences("removed-message-user", { enabled: true, preview: false });
  await memoryMessageNotificationStore.saveToken("removed-message-user", "ios:abcdef12", "10000000-0000-4000-8000-000000000009", 1);
  const result = await notifyPlanUpdate({ planId: id, reason: "start_changed", title: "Plan", body: "Changed the start" }, async () => {
    removeMemoryPlanInviteRsvpMember(id, seat.id);
    return ["removed-message-user"];
  });
  expect(result.targeted).toBe(0);
  expect(sendMock).not.toHaveBeenCalled();
});
