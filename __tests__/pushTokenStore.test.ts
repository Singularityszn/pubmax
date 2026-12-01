import { beforeEach, describe, expect, it } from "vitest";

// Exercise validation + the in-memory push-token store directly — no live
// Supabase, no env keys. This is the same backend the route uses when Supabase
// is unconfigured; the Supabase path shares validatePushToken and the DTO shape.
import {
  MAX_TOKEN_LENGTH,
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
  it("accepts a trimmed token with a known platform", () => {
    const result = validatePushToken({ token: "  apns-abc123  ", platform: "ios" });
    expect(result).toEqual({ ok: true, input: { token: "apns-abc123", platform: "ios" } });
  });

  it("rejects a missing / blank / non-string token", () => {
    for (const token of [undefined, "", "   ", 42, null]) {
      const result = validatePushToken({ token, platform: "ios" });
      expect(result.ok).toBe(false);
    }
  });

  it("rejects a token over the length cap", () => {
    const result = validatePushToken({
      token: "x".repeat(MAX_TOKEN_LENGTH + 1),
      platform: "ios",
    });
    expect(result.ok).toBe(false);
  });

  it("rejects unknown platforms", () => {
    for (const platform of [undefined, "desktop", "IOS", 1]) {
      const result = validatePushToken({ token: "tok", platform });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toMatch(/ios, android or web/);
    }
  });

  it("accepts a valid identity-free web subscription only on the web platform", () => {
    expect(validatePushToken({ token: WEB_TOKEN, platform: "web" })).toEqual({
      ok: true,
      input: { token: WEB_TOKEN, platform: "web" },
    });
    expect(validatePushToken({ token: WEB_TOKEN, platform: "ios" }).ok).toBe(false);
    expect(validatePushToken({ token: "not-a-subscription", platform: "web" }).ok).toBe(false);
  });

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
  it("saves a token and returns the public DTO shape", async () => {
    const dto = await memoryPushTokenStore.save({ token: "tok-1", platform: "ios" });
    expect(Object.keys(dto).sort()).toEqual(
      ["createdAt", "lastSeenAt", "platform", "token"].sort(),
    );
    expect(dto.token).toBe("tok-1");
    expect(dto.platform).toBe("ios");
    expect(typeof dto.createdAt).toBe("string");
  });

  it("re-registering the same token upserts (no duplicate rows)", async () => {
    const first = await memoryPushTokenStore.save({ token: "tok-1", platform: "ios" });
    const second = await memoryPushTokenStore.save({ token: "tok-1", platform: "ios" });
    expect(__listMemoryPushTokens()).toHaveLength(1);
    // Original registration time survives; last_seen refreshes.
    expect(second.createdAt).toBe(first.createdAt);
  });

  it("stores distinct tokens independently", async () => {
    await memoryPushTokenStore.save({ token: "tok-1", platform: "ios" });
    await memoryPushTokenStore.save({ token: "tok-2", platform: "android" });
    expect(__listMemoryPushTokens().map((t) => t.token)).toEqual(["tok-1", "tok-2"]);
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
    expect(await store.planTargets("fake-plan", ["fake-user-a"])).toEqual([]);
    await store.writePlanOwner({ token: "fake-device", platform: "ios" }, "fake-user-b", 3, undefined, undefined, 1);
    expect(await store.planTargets("fake-plan", ["fake-user-a"])).toEqual([]);
    expect(await store.planTargets("fake-plan", ["fake-user-b"])).toEqual([{ token: "fake-device", platform: "ios" }]);
  });
});

it("rejects a stale session generation even when its write sequence is newer", async () => {
  const device = { token: "fake-device", platform: "ios" as const };
  expect(await memoryPushTokenStore.writePlanOwner(device, "fake-a", 1, "fake-session", undefined, 0)).toEqual({ applied: true, generation: 0 });
  expect(await memoryPushTokenStore.writePlanOwner(device, null, 2, undefined, "fake-a")).toEqual({ applied: true, generation: 1 });
  expect(await memoryPushTokenStore.writePlanOwner(device, "fake-a", 3, "fake-session", undefined, 0)).toEqual({ applied: false, generation: null });
  expect(await memoryPushTokenStore.planTargets("fake-plan", ["fake-a"])).toEqual([]);
});

it("lets the verified current session detach when a stale tab replaced the local binding", async () => {
  const device = { token: "fake-device", platform: "ios" as const };
  expect(await memoryPushTokenStore.writePlanOwner(device, "fake-b", 1, "fake-session-b", undefined, 0)).toMatchObject({ applied: true });
  expect(await memoryPushTokenStore.writePlanOwner(device, null, 2, undefined, "fake-a", undefined, "fake-session-a", "fake-b", "fake-session-b")).toEqual({ applied: true, generation: 1 });
  expect(await memoryPushTokenStore.planTargets("fake-plan", ["fake-b"])).toEqual([]);
});

it("invalidates delivery without deleting the Plan ownership ordering history", async () => {
  const device = { token: "expired-device", platform: "ios" as const };
  await memoryPushTokenStore.save(device);
  await memoryPushTokenStore.writePlanOwner(device, "fake-a", 5, "session-a", undefined, 0);
  await memoryPushTokenStore.invalidate(device.token);
  expect(await memoryPushTokenStore.planTargets("fake-plan", ["fake-a"])).toEqual([]);
  expect(await memoryPushTokenStore.list()).toEqual([]);
  expect(await memoryPushTokenStore.writePlanOwner(device, "fake-a", 4, "session-a", undefined, 0)).toMatchObject({ applied: false });
});

it("keeps Plan eligibility when a public subscription is removed", async () => {
  const device = { token: "shared-device", platform: "ios" as const };
  await memoryPushTokenStore.save(device);
  await memoryPushTokenStore.writePlanOwner(device, "fake-a", 1, "session-a", undefined, 0);
  await memoryPushTokenStore.delete(device.token);
  expect(await memoryPushTokenStore.planTargets("fake-plan", ["fake-a"])).toEqual([device]);
});
