import { beforeEach, describe, expect, it } from "vitest";

// Exercise validation + the in-memory push-token store directly — no live
// Supabase, no env keys. This is the same backend the route uses when Supabase
// is unconfigured; the Supabase path shares validatePushToken and the DTO shape.
import {
  memoryPushTokenStore,
  validatePushToken,
  __listMemoryPushTokens,
  __resetMemoryPushTokens,
} from "@/lib/pushTokenStore";
import { encodeWebPushSubscription } from "@/lib/webPushSubscription";

const WEB_TOKEN = encodeWebPushSubscription({
  endpoint: "https://updates.push.services.mozilla.com/wpush/v2/abc",
  expirationTime: null,
  keys: { p256dh: "A".repeat(87), auth: "B".repeat(22) },
})!;

function uncheckedWebToken(endpoint: string): string {
  return `webpush:${Buffer.from(JSON.stringify({
    endpoint,
    expirationTime: null,
    keys: { p256dh: "A".repeat(87), auth: "B".repeat(22) },
  })).toString("base64url")}`;
}

beforeEach(() => {
  __resetMemoryPushTokens();
});

describe("validatePushToken", () => {
  it("rejects SSRF endpoints before persistence", () => {
    for (const endpoint of [
      "https://127.0.0.1/wpush/token",
      "https://10.0.0.8/wpush/token",
      "https://169.254.169.254/latest/meta-data",
      "https://[::1]/wpush/token",
      "https://localhost/wpush/token",
      "https://push.example.test/wpush/token",
      "https://fcm.googleapis.com:444/fcm/send/token",
    ]) {
      expect(validatePushToken({ token: uncheckedWebToken(endpoint), platform: "web" }).ok, endpoint).toBe(false);
    }
  });
});

describe("memoryPushTokenStore", () => {
  it("re-registering the same token upserts (no duplicate rows)", async () => {
    const first = await memoryPushTokenStore.save({ token: "tok-1", platform: "ios" });
    const second = await memoryPushTokenStore.save({ token: "tok-1", platform: "ios" });
    expect(__listMemoryPushTokens()).toHaveLength(1);
    // Original registration time survives; last_seen refreshes.
    expect(second.createdAt).toBe(first.createdAt);
  });

  it("stores a web subscription without attaching identity", async () => {
    const row = await memoryPushTokenStore.save({ token: WEB_TOKEN, platform: "web" });
    expect(row).toMatchObject({ token: WEB_TOKEN, platform: "web" });
    expect(row).not.toHaveProperty("userId");
    expect(row).not.toHaveProperty("planId");
  });
});

describe("Plan device ownership", () => {
  it("keeps a later detach when an earlier bind arrives late", async () => {
    const store = memoryPushTokenStore;
    await store.writePlanOwner({ token: "fake-device", platform: "ios" }, null, 2);
    await store.writePlanOwner({ token: "fake-device", platform: "ios" }, "fake-user-a", 1, undefined, undefined, 0);
    expect(await store.accountTargets(["fake-user-a"])).toEqual([]);
    await store.writePlanOwner({ token: "fake-device", platform: "ios" }, "fake-user-b", 3, undefined, undefined, 1);
    expect(await store.accountTargets(["fake-user-a"])).toEqual([]);
    expect(await store.accountTargets(["fake-user-b"])).toEqual([{ token: "fake-device", platform: "ios" }]);
  });
});

it("rejects a stale session generation even when its write sequence is newer", async () => {
  const device = { token: "fake-device", platform: "ios" as const };
  expect(await memoryPushTokenStore.writePlanOwner(device, "fake-a", 1, "fake-session", undefined, 0)).toEqual({ applied: true, generation: 0 });
  expect(await memoryPushTokenStore.writePlanOwner(device, null, 2, undefined, "fake-a")).toEqual({ applied: true, generation: 1 });
  expect(await memoryPushTokenStore.writePlanOwner(device, "fake-a", 3, "fake-session", undefined, 0)).toEqual({ applied: false, generation: null });
  expect(await memoryPushTokenStore.accountTargets(["fake-a"])).toEqual([]);
});

it("lets the verified current session detach when a stale tab replaced the local binding", async () => {
  const device = { token: "fake-device", platform: "ios" as const };
  expect(await memoryPushTokenStore.writePlanOwner(device, "fake-b", 1, "fake-session-b", undefined, 0)).toMatchObject({ applied: true });
  expect(await memoryPushTokenStore.writePlanOwner(device, null, 2, undefined, "fake-a", undefined, "fake-session-a", "fake-b", "fake-session-b")).toEqual({ applied: true, generation: 1 });
  expect(await memoryPushTokenStore.accountTargets(["fake-b"])).toEqual([]);
});
