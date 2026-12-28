import { beforeEach, expect, it, vi } from "vitest";

vi.mock("@/lib/contributionIdentity.server", () => ({ resolveContributionIdentity: vi.fn() }));
vi.mock("@/lib/pushProvider", () => ({ isNativePushConfigured: vi.fn(() => true) }));
vi.mock("@/lib/pintDrops", () => ({ isLimited: vi.fn(async () => false) }));

import { GET, POST } from "@/app/api/price-alert/route";
import { resolveContributionIdentity } from "@/lib/contributionIdentity.server";
import { __resetPriceAlertStore, priceAlertStore } from "@/lib/priceAlertStore";
import { isNativePushConfigured } from "@/lib/pushProvider";
import { encodeWebPushSubscription } from "@/lib/webPushSubscription";

const token = encodeWebPushSubscription({ endpoint: "https://updates.push.services.mozilla.com/wpush/v2/test", expirationTime: null, keys: { p256dh: "A".repeat(87), auth: "B".repeat(22) } })!;
const request = (body: object) => new Request("http://localhost/api/price-alert", { method: "POST", body: JSON.stringify(body) });

beforeEach(() => {
  __resetPriceAlertStore();
  vi.mocked(resolveContributionIdentity).mockResolvedValue({ ok: true, accountId: "account-a", actor: "profile:a", handle: "test" });
});

it("saves and removes an alert without returning its subscription secret", async () => {
  expect((await POST(request({ area: "camden", thresholdPence: 500, token }))).status).toBe(200);
  const read = await GET(new Request("http://localhost/api/price-alert"));
  expect(await read.json()).toEqual({ enabled: true, area: "camden", thresholdPence: 500, status: "pending" });
  expect((await POST(request({ enabled: false }))).status).toBe(200);
  expect(await (await GET(new Request("http://localhost/api/price-alert"))).json()).toEqual({ enabled: false });
});

it("refuses invalid preferences and unauthenticated writes", async () => {
  expect((await POST(request({ area: "unknown", thresholdPence: 500, token }))).status).toBe(400);
  expect((await POST(request({ area: "camden", thresholdPence: 0, token }))).status).toBe(400);
  expect((await POST(request({ area: "camden", thresholdPence: 500, token: "bad" }))).status).toBe(400);
  vi.mocked(resolveContributionIdentity).mockResolvedValue({ ok: false, body: { error: "Sign in" }, httpStatus: 401 });
  expect((await POST(request({ enabled: false }))).status).toBe(401);
});

it.each([1, 399, 400, 450, 475, 550, 600, 601, 100000, 450.5, "500"])("rejects a threshold other than 500 pence: %s", async (thresholdPence) => {
  expect((await POST(request({ area: "camden", thresholdPence, token }))).status).toBe(400);
  expect(await (await GET(new Request("http://localhost/api/price-alert"))).json()).toEqual({ enabled: false });
});

it("does not expose or remove another account's alert", async () => {
  await POST(request({ area: "camden", thresholdPence: 500, token }));
  vi.mocked(resolveContributionIdentity).mockResolvedValue({ ok: true, accountId: "account-b", actor: "profile:b", handle: "other" });
  expect(await (await GET(new Request("http://localhost/api/price-alert"))).json()).toEqual({ enabled: false });
  await POST(request({ enabled: false, accountId: "account-a" }));
  vi.mocked(resolveContributionIdentity).mockResolvedValue({ ok: true, accountId: "account-a", actor: "profile:a", handle: "test" });
  expect(await (await GET(new Request("http://localhost/api/price-alert"))).json()).toMatchObject({ enabled: true, area: "camden" });
});

it.each(["ios:" + "AB".repeat(32), "android:fcm-device:AbC_54321"])("moves an alert to the native device without disclosing its token: %s", async (native) => {
  const preference = { area: "camden", thresholdPence: 500 };
  await POST(request({ ...preference, token }));
  const save = await POST(request({ ...preference, token: native }));
  expect(await save.json()).toEqual({ ...preference, enabled: true, status: "pending" });
  expect((await priceAlertStore().get("account-a"))?.token).toBe(native.startsWith("ios:") ? native.toLowerCase() : native);
  vi.mocked(resolveContributionIdentity).mockResolvedValue({ ok: true, accountId: "account-b", actor: "profile:b", handle: "other" });
  await POST(request({ ...preference, token: native.startsWith("ios:") ? native.toLowerCase() : native }));
  expect(await priceAlertStore().get("account-a")).toBeNull();
  expect((await POST(request({ enabled: false }))).status).toBe(200);
  expect(await priceAlertStore().get("account-b")).toBeNull();
});

it("rejects malformed device registrations without replacing a working browser alert", async () => {
  const preference = { area: "camden", thresholdPence: 500 };
  await POST(request({ ...preference, token }));
  for (const value of ["ios:", "ios:not-hex", "ios:ABC", "android:ios:abcd", "android:bad token", "android:" + "a".repeat(2041), "android:" + token, "other:123"]) {
    expect((await POST(request({ ...preference, token: value }))).status).toBe(400);
  }
  expect((await priceAlertStore().get("account-a"))?.token).toBe(token);
});

it("preserves the browser alert if native delivery is unavailable or outside London", async () => {
  const preference = { area: "camden", thresholdPence: 500 };
  await POST(request({ ...preference, token }));
  for (const device of ["ios:" + "ab".repeat(32), "android:Token-for-FCM"]) {
    vi.mocked(isNativePushConfigured).mockReturnValueOnce(false);
    expect((await POST(request({ ...preference, token: device }))).status).toBe(503);
    expect((await POST(request({ ...preference, area: "bristol-eastville", token: device }))).status).toBe(400);
  }
  expect((await priceAlertStore().get("account-a"))?.token).toBe(token);
});

it("rotates only an owned native price alert without changing its area or reactivating a replaced device", async () => {
  const previousToken = "android:old-device-token";
  const next = "android:new-device-token";
  const store = priceAlertStore();
  const preference = { area: "camden", thresholdPence: 500 };
  await POST(request({ ...preference, token: previousToken }));
  await store.activatePending("9999", "test", 1);
  const rotate = (from: string, to: string) => POST(request({ previousToken: from, token: to }));
  expect(await (await rotate(previousToken, next)).json()).toEqual({ refreshed: true });
  expect(await (await rotate(previousToken, next)).json()).toEqual({ refreshed: true });
  expect((await rotate(next, "ios:" + "ab".repeat(32))).status).toBe(400);
  expect((await rotate(next, token)).status).toBe(400);
  expect(await store.get("account-a")).toMatchObject({ ...preference, token: next, status: "active" });
  await store.save("account-b", { ...preference, token: previousToken });
  expect(await (await rotate(next, previousToken)).json()).toEqual({ refreshed: false });
  expect((await store.get("account-b"))?.token).toBe(previousToken);
  await POST(request({ ...preference, token }));
  expect(await (await rotate(next, "android:delayed-token")).json()).toEqual({ refreshed: false });
  expect((await store.get("account-a"))?.token).toBe(token);
  await POST(request({ enabled: false }));
  expect(await (await rotate(next, "android:delayed-token")).json()).toEqual({ refreshed: false });
  expect(await store.get("account-a")).toBeNull();
});
