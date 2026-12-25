// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { releaseMessagePush, flushMessagePushReleases, recordMessagePushBinding, registerNativeMessagePush } from "@/lib/messageNotificationLifecycle";
const account = vi.hoisted(() => ({ active: "A", owner: "", enabled: true, posts: [] as Record<string, unknown>[], subscribe: null as null | ((signal?: AbortSignal | null) => Promise<Response>) }));
const native = vi.hoisted(() => ({
  token: "fcm:initial",
  register: vi.fn(async (_request: boolean, save: (token: string) => Promise<boolean>) => save(native.token)),
  clear: vi.fn<(signal: AbortSignal) => Promise<void>>(async () => {}),
  getDeliveredNotifications: vi.fn(async () => ({ notifications: [{ id: "message", tag: "message:c1", data: { kind: "message" } }] })),
  removeDeliveredNotifications: vi.fn(async () => {}),
}));
vi.mock("@/lib/nativePush", () => ({ registerNativePushWithPermissionRequest: native.register, clearDeliveredNativeMessagePush: native.clear }));
vi.mock("@capacitor/push-notifications", () => ({ PushNotifications: {
  getDeliveredNotifications: native.getDeliveredNotifications,
  removeDeliveredNotifications: native.removeDeliveredNotifications,
} }));
vi.mock("@/lib/authProviderRevision", () => ({ providerOwnsSession: (_provider: string, userId: string) => account.active === userId, readProviderAccountSignal: () => new AbortController().signal }));
vi.mock("@/lib/authedFetch", async (importOriginal) => ({ ...await importOriginal<typeof import("@/lib/authedFetch")>(), authedActionFetch: async (_url: string, init: RequestInit) => {
  if (init?.method === "POST") { account.posts.push(JSON.parse(String(init.body))); if (account.subscribe) return account.subscribe(init.signal); account.owner = account.enabled ? account.active : ""; return Response.json({ ok: true, bound: account.enabled, sessionId: "22222222-2222-4222-8222-222222222222" }); }
  return Response.json({ enabled: account.enabled });
} }));
import { encodeWebPushSubscription } from "@/lib/webPushSubscription";
import { restoreMessagePushAccount, saveMessageNotificationSetting } from "@/lib/messageNotificationClient";

const unsubscribe = vi.fn(async () => true);
const close = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  account.subscribe = null;
  account.posts = [];
  account.active = "A";
  account.enabled = true;
  localStorage.clear();
  sessionStorage.clear();
  recordMessagePushBinding(encodeWebPushSubscription({ endpoint: "https://web.push.apple.com/device", keys: { p256dh: "public_key_material", auth: "secret_auth_material" } })!, "22222222-2222-4222-8222-222222222222");
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true })));
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: {
    getRegistration: async () => ({
      active: { scriptURL: "https://pubmaxxing.com/sw.js?cache-policy=plan-preview-safe-v2", postMessage: () => { throw new Error("Legacy worker does not acknowledge previews"); } },
      pushManager: { getSubscription: async () => ({ unsubscribe, toJSON: () => ({ endpoint: "https://web.push.apple.com/device", keys: { p256dh: "public_key_material", auth: "secret_auth_material" } }) }) },
      getNotifications: async () => [{ data: { recipientId: "old-account" }, close }],
    }),
  } });
});
afterEach(async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ok: true })));
  await flushMessagePushReleases();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(window, "Capacitor");
});

describe("message alerts on account departure", () => {
  it("restores an opted-in native device, releases a rotated token, and detaches on departure", async () => {
    Reflect.set(window, "Capacitor", { isNativePlatform: () => true, getPlatform: () => "android" });
    const signal = new AbortController().signal;
    const uid = "22222222-2222-4222-8222-222222222222";
    await restoreMessagePushAccount(signal, "A");
    expect(native.register).not.toHaveBeenCalled();

    native.token = "fcm:initial";
    const original = await registerNativeMessagePush(true, signal);
    expect(original).toBe("android:fcm:initial");
    await saveMessageNotificationSetting({ action: "subscribe", token: original }, signal);
    const initialSequence = account.posts[0]!.sequence as number;
    native.token = "fcm:rotated";
    await restoreMessagePushAccount(signal, "A");
    await flushMessagePushReleases();

    expect(account.posts[1]).toMatchObject({ action: "restore", token: "android:fcm:rotated" });
    expect(native.register.mock.calls.map(([request]) => request)).toEqual([true, false]);
    const released = vi.mocked(fetch).mock.calls.map(([, init]) => JSON.parse(String(init?.body)));
    expect(released).toContainEqual({ token: original, sessionId: uid, sequence: account.posts[1]!.sequence });
    expect(released[0].sequence).toBeGreaterThan(initialSequence);

    await releaseMessagePush();
    expect(native.clear).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenLastCalledWith("/api/message-notifications", expect.objectContaining({
      method: "DELETE",
      body: expect.stringContaining("android:fcm:rotated"),
    }));
  });
  it.each(["restore", "subscribe"] as const)("does not let a delayed %s erase the detach after departure", async operation => {
    const registration = (await navigator.serviceWorker.getRegistration())!;
    const subscription = await registration.pushManager.getSubscription();
    vi.spyOn(navigator.serviceWorker, "getRegistration").mockResolvedValue(registration);
    let resume!: () => void;
    let entered!: () => void;
    const started = new Promise<void>(resolve => { entered = resolve; });
    const held = new Promise<void>(resolve => { resume = resolve; });
    if (operation === "restore") vi.spyOn(registration, "getNotifications").mockImplementationOnce(async () => { entered(); await held; return []; });
    else vi.spyOn(registration.pushManager, "getSubscription").mockImplementationOnce(async () => { entered(); await held; return subscription; });
    const write = vi.fn(async () => { account.owner = "A"; return Response.json({ bound: true, sessionId: "22222222-2222-4222-8222-222222222222" }); });
    account.subscribe = write;
    account.owner = "A";
    vi.stubGlobal("fetch", vi.fn(async () => { account.owner = ""; return Response.json({ ok: true }); }));
    const token = encodeWebPushSubscription(subscription!.toJSON())!;
    const work = (operation === "restore" ? restoreMessagePushAccount(new AbortController().signal, "A") : saveMessageNotificationSetting({ action: "subscribe", token })).catch(() => undefined);
    await started;
    const departure = releaseMessagePush();
    resume();
    try {
      await Promise.all([work, departure]);
      expect(write).not.toHaveBeenCalled();
      expect(account.owner).toBe("");
      expect(JSON.parse(localStorage.getItem("pubmax:pending-message-detach")!)).toEqual([]);
    } finally { vi.restoreAllMocks(); }
  });
  it("restores ownership after A to B to A without another permission prompt", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { account.owner = ""; return Response.json({ ok: true }); }));
    account.enabled = true;
    for (const active of ["A", "B", "A"]) {
      account.active = active;
      await restoreMessagePushAccount(new AbortController().signal, active);
      expect(account.owner).toBe(active);
    }
    account.active = "B";
    account.enabled = false;
    await restoreMessagePushAccount(new AbortController().signal, account.active);
    expect(account.owner).toBe("");
  });
  it("waits for an accepted subscription before releasing it on departure", async () => {
    let finish!: () => void;
    let started!: () => void;
    const accepted = new Promise<void>((resolve) => { started = resolve; });
    account.active = "A";
    account.enabled = true;
    let subscriptionSignal: AbortSignal | null | undefined;
    account.subscribe = async (signal) => {
      subscriptionSignal = signal;
      started();
      await new Promise<void>((resolve) => { finish = resolve; });
      account.owner = "A";
      return Response.json({ ok: true, bound: true, sessionId: "22222222-2222-4222-8222-222222222222" });
    };
    vi.stubGlobal("fetch", vi.fn(async () => { account.owner = ""; return Response.json({ ok: true }); }));
    const controller = new AbortController();
    const restoring = restoreMessagePushAccount(controller.signal, "A");
    await accepted;
    controller.abort();
    const departing = releaseMessagePush();
    try { expect(subscriptionSignal?.aborted).toBe(false); } finally { finish(); await Promise.all([restoring, departing]); }
    expect(account.owner).toBe("");
  });
  it("releases a legacy worker without requiring the new preview acknowledgement and closes old notifications without using CacheStorage", async () => {
    const fetch = vi.fn(async () => Response.json({ ok: true }));
    vi.stubGlobal("fetch", fetch);
    vi.stubGlobal("caches", { open: () => { throw new Error("storage unavailable"); } });
    await releaseMessagePush();
    expect(fetch).toHaveBeenCalledWith("/api/message-notifications", expect.objectContaining({ method: "DELETE", keepalive: true }));
    expect(close).toHaveBeenCalledTimes(1);
    expect(unsubscribe).not.toHaveBeenCalled();
  });
  it("completes offline departure and retries only the message detach on next contact", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Offline"); }));
    await expect(releaseMessagePush()).resolves.toBeUndefined();
    expect(unsubscribe).not.toHaveBeenCalled();
    expect(JSON.parse(localStorage.getItem("pubmax:pending-message-detach")!)).toHaveLength(1);
    const recovered = vi.fn(async () => Response.json({ ok: true }));
    vi.stubGlobal("fetch", recovered);
    await flushMessagePushReleases();
    expect(recovered).toHaveBeenCalledOnce();
    expect(JSON.parse(localStorage.getItem("pubmax:pending-message-detach")!)).toEqual([]);
  });
  it("drops a permanently invalid detach and still releases the next device", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("Offline"); }));
    await releaseMessagePush();
    const other = encodeWebPushSubscription({ endpoint: "https://web.push.apple.com/other-device", keys: { p256dh: "public_key_material", auth: "secret_auth_material" } })!;
    recordMessagePushBinding(other, "33333333-3333-4333-8333-333333333333");
    await releaseMessagePush();
    let released = 0;
    vi.stubGlobal("fetch", vi.fn(async () => { released++; return released === 1 ? new Response(null, { status: 400 }) : Response.json({ ok: true }); }));
    await flushMessagePushReleases();
    expect(released).toBe(2);
    expect(JSON.parse(localStorage.getItem("pubmax:pending-message-detach")!)).toEqual([]);
  });
  it.each([408, 200])("retains a detach after a transient or captive-portal %i response", async (status) => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Pub Wi-Fi sign in", { status })));
    await releaseMessagePush();
    expect(JSON.parse(localStorage.getItem("pubmax:pending-message-detach")!)).toHaveLength(1);
  });
  it("does not wait longer than three seconds for an unresponsive preview worker", async () => {
    vi.useFakeTimers();
    try {
      const registration = await navigator.serviceWorker.getRegistration();
      Object.defineProperty(navigator.serviceWorker, "getRegistration", { value: async () => ({ ...registration, active: { scriptURL: "https://pubmaxxing.com/sw.js?message-previews=1", postMessage: vi.fn() } }), configurable: true });
      vi.stubGlobal("MessageChannel", class { port1 = { close() {}, onmessage: null }; port2 = {}; });
      const departing = releaseMessagePush();
      await vi.advanceTimersByTimeAsync(3_000);
      await expect(departing).resolves.toBeUndefined();
      expect(unsubscribe).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });
});
