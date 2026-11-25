// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase", async (original) => ({
  ...(await original<typeof import("@/lib/supabase")>()), isSupabaseConfigured: () => false,
}));
vi.mock("@/lib/serverEnv", () => ({ assertServerEnv: () => {} }));
vi.mock("@/lib/pintDrops", () => ({ isLimited: async () => false }));
vi.mock("@/lib/authServer", () => ({
  bearerToken: (request: Request) => request.headers.get("authorization")?.slice(7) ?? null,
  callerUserId: async (request: Request) => {
    const bearer = request.headers.get("authorization")?.slice(7);
    return bearer === first.access_token || bearer === returned.access_token ? "account-a"
      : bearer === second.access_token ? "account-b" : null;
  },
}));

import { PATCH, POST } from "@/app/api/push-tokens/route";
import { reconcilePlanPushAccount, saveDevicePushRegistration } from "@/lib/planPushRegistration";
import { __resetMemoryPushTokens, memoryPushTokenStore } from "@/lib/pushTokenStore";
import { __resetMemoryProfiles, __seedMemoryOwnedProfile } from "@/lib/profileStore";
import { __resetMemoryPlans, memoryPlanStore } from "@/lib/planStore";
import { encodeWebPushSubscription } from "@/lib/webPushSubscription";

function session(userId: string, sessionId: string) {
  return {
    user: { id: userId },
    access_token: `test.${btoa(JSON.stringify({ sub: userId, session_id: sessionId }))}.test`,
  };
}
const first = session("account-a", "11111111-1111-4111-8111-111111111111");
const second = session("account-b", "22222222-2222-4222-8222-222222222222");
const returned = session("account-a", "33333333-3333-4333-8333-333333333333");

beforeEach(async () => {
  localStorage.clear();
  __resetMemoryPushTokens();
  __resetMemoryProfiles();
  __resetMemoryPlans();
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) =>
    (init.method === "PATCH" ? PATCH : POST)(new Request("https://example.test/api/push-tokens", init))));
  await reconcilePlanPushAccount(null);
});
afterEach(() => vi.unstubAllGlobals());

it.each(["ios", "android", "web"] as const)("keeps %s Plan consent with its account across switch and sign-in", async (platform) => {
  __seedMemoryOwnedProfile("member-a", "account-a");
  __seedMemoryOwnedProfile("member-b", "account-b");
  const created = await memoryPlanStore.create({
    title: "Test Plan", creatorName: "Host", startTime: new Date(Date.now() + 3_600_000).toISOString(),
    stops: ["a", "b", "c"].map((id, position) => ({ venueId: id, venueName: id, position })),
  });
  if (!created.ok) throw new Error("Plan fixture failed");
  const planId = created.plan.plan.id;
  expect((await memoryPlanStore.join(planId, "Member A", { userId: "account-a" })).ok).toBe(true);
  expect((await memoryPlanStore.join(planId, "Member B", { userId: "account-b" })).ok).toBe(true);
  const input = { platform, token: platform === "web" ? encodeWebPushSubscription({
    endpoint: "https://fcm.googleapis.com/fcm/send/test-device",
    keys: { p256dh: "A".repeat(87), auth: "B".repeat(22) },
  })! : "test-device" };

  await reconcilePlanPushAccount(first);
  expect(await saveDevicePushRegistration(input, "account-a")).toBe(true);
  expect(await memoryPushTokenStore.listForPlan(planId)).toEqual([input]);
  expect(await reconcilePlanPushAccount(second)).toBe(true);
  expect(await memoryPushTokenStore.listForPlan(planId)).toEqual([]);
  expect(await saveDevicePushRegistration(input, "account-a")).toBe(false);
  expect(await memoryPushTokenStore.listForPlan(planId)).toEqual([]);
  expect(await saveDevicePushRegistration(input)).toBe(true);
  expect(await memoryPushTokenStore.listForPlan(planId)).toEqual([]);
  expect(await memoryPushTokenStore.list()).toHaveLength(1);
  expect(await reconcilePlanPushAccount(null)).toBe(true);
  expect(await memoryPushTokenStore.listForPlan(planId)).toEqual([]);
  expect(await reconcilePlanPushAccount(returned)).toBe(true);
  expect(await memoryPushTokenStore.listForPlan(planId)).toEqual([input]);

  const rotated = { platform, token: platform === "web" ? encodeWebPushSubscription({
    endpoint: "https://fcm.googleapis.com/fcm/send/test-rotated-device",
    keys: { p256dh: "A".repeat(87), auth: "B".repeat(22) },
  })! : "test-rotated-device" };
  expect(await saveDevicePushRegistration(rotated)).toBe(true);
  expect(await memoryPushTokenStore.listForPlan(planId)).toEqual([rotated]);
  expect(await reconcilePlanPushAccount(null)).toBe(true);
  expect(await memoryPushTokenStore.listForPlan(planId)).toEqual([]);
  expect(await memoryPushTokenStore.list()).toHaveLength(2);
});

it("reports failed detachment and does not grant consent to a different account", async () => {
  await reconcilePlanPushAccount(first);
  expect(await saveDevicePushRegistration({ token: "test-device", platform: "ios" }, "account-a")).toBe(true);
  vi.stubGlobal("fetch", vi.fn(async () => new Response(null, { status: 503 })));
  expect(await reconcilePlanPushAccount(null)).toBe(false);
  expect(await reconcilePlanPushAccount(second)).toBe(false);
});
