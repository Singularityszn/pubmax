// @vitest-environment jsdom
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  user: "fake-a",
  platform: null as "ios" | "android" | null,
  fetch: vi.fn(),
  nativeRegister: vi.fn(),
  nativeToken: undefined as undefined | ((token: { value: string }) => void),
}));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: { id: fixture.user } }) }));
vi.mock("@/lib/authProviderRevision", () => ({ providerOwnsSession: () => true }));
vi.mock("@/lib/deviceAccountIdentity", () => ({ deviceAccountOwner: () => "fake-a" }));
vi.mock("@/lib/authedFetch", async importOriginal => ({
  ...await importOriginal<typeof import("@/lib/authedFetch")>(),
  authedActionFetch: fixture.fetch,
}));
vi.mock("@/lib/nativePlatform", () => ({ nativePlatform: () => fixture.platform, isNativeApp: () => fixture.platform !== null }));
vi.mock("@capacitor/push-notifications", () => ({ PushNotifications: {
  checkPermissions: async () => ({ receive: "granted" }),
  addListener: async (event: string, listener: (token: { value: string }) => void) => {
    if (event === "registration") fixture.nativeToken = listener;
    return { remove: async () => undefined };
  },
  register: fixture.nativeRegister,
} }));

import PlanPushPref from "@/components/profile/PlanPushPref";
import { enablePlanPush, forgetDeletedAccountPlanPush, planPushEnabled, releasePlanPush, startPlanPushSession } from "@/lib/planPushRegistration";
import { memoryPushTokenStore, __resetMemoryPushTokens } from "@/lib/pushTokenStore";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null;
let container: HTMLDivElement;
let subscription: ReturnType<typeof Promise.withResolvers<PushSubscription>>;
let setupStarted: ReturnType<typeof Promise.withResolvers<void>>;
const fakeSubscription: PushSubscription = {
  endpoint: "https://fcm.googleapis.com/fcm/send/fake-plan-device",
  expirationTime: null,
  options: { applicationServerKey: null, userVisibleOnly: true },
  getKey: () => null,
  unsubscribe: async () => true,
  toJSON: () => ({
    endpoint: "https://fcm.googleapis.com/fcm/send/fake-plan-device",
    keys: { p256dh: "A".repeat(87), auth: "B".repeat(22) },
  }),
};

beforeEach(() => {
  vi.stubGlobal("AbortSignal", new Proxy(AbortSignal, {
    get: (target, key, receiver) => key === "any" || key === "timeout" ? undefined : Reflect.get(target, key, receiver),
  }));
  localStorage.clear();
  sessionStorage.clear();
  __resetMemoryPushTokens();
  startPlanPushSession(null);
  startPlanPushSession("fake-a", "fake-session-a");
  fixture.user = "fake-a";
  fixture.platform = null;
  fixture.fetch.mockReset().mockImplementation(async (_url: string, init: RequestInit) => init.method ? Response.json({ ok: true, generation: init.method === "POST" ? 0 : 1 }) : Response.json({ off: false }));
  fixture.nativeToken = undefined;
  subscription = Promise.withResolvers<PushSubscription>();
  setupStarted = Promise.withResolvers<void>();
  fixture.nativeRegister.mockReset().mockImplementation(async () => { setupStarted.resolve(); });
  vi.stubEnv("NEXT_PUBLIC_VAPID_PUBLIC_KEY", "A".repeat(87));
  vi.stubGlobal("Notification", { permission: "granted" });
  vi.stubGlobal("PushManager", class {});
  Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: {
    ready: Promise.resolve({ pushManager: {
      getSubscription: async () => null,
      subscribe: () => { setupStarted.resolve(); return subscription.promise; },
    } }),
  } });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root?.unmount());
  container.remove();
  delete (navigator as { serviceWorker?: unknown }).serviceWorker;
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function start(platform: "ios" | "android" | null): Promise<void> {
  fixture.platform = platform;
  await act(async () => { root!.render(createElement(StrictMode, null, createElement(PlanPushPref))); });
  await act(async () => { container.querySelectorAll("button")[1]!.click(); await setupStarted.promise; });
}

async function finishSetup(): Promise<void> {
  await act(async () => {
    if (fixture.platform) fixture.nativeToken!({ value: "fake-native-device" });
    else subscription.resolve(fakeSubscription);
  });
}

it.each([null, "ios", "android"] as const)("does not register a late %s token after settings closes", async platform => {
  await start(platform);
  await act(async () => { root!.unmount(); });
  root = null;
  await finishSetup();
  expect(fixture.fetch.mock.calls.filter(([, init]) => init.method)).toHaveLength(0);
  expect(planPushEnabled("fake-a")).toBe(false);
});

it.each([null, "ios", "android"] as const)("registers and removes this %s device independently", async platform => {
  await start(platform);
  await finishSetup();
  expect(planPushEnabled("fake-a")).toBe(true);
  expect(container.querySelectorAll("button")[0]?.textContent).toBe("Turn off Plan alerts");
  await act(async () => { container.querySelectorAll("button")[1]!.click(); });
  expect(planPushEnabled("fake-a")).toBe(false);
  expect(fixture.fetch.mock.calls.filter(([, init]) => init.method).map(([, init]) => JSON.parse(String(init.body)).optOut)).toEqual([undefined, undefined]);
});

const deviceLabel = () => container.querySelectorAll("button")[1]?.textContent;
const ADD = "Add this browser to Plan alerts";
const REMOVE = "Remove this browser from Plan alerts";

it("updates open settings after binding changes elsewhere in the same tab", async () => {
  await act(async () => { root!.render(createElement(PlanPushPref)); });
  expect(deviceLabel()).toBe(ADD);
  await act(async () => { await enablePlanPush("fake-device", "web", "fake-a"); });
  expect(deviceLabel()).toBe(REMOVE);
  await act(async () => { await releasePlanPush("fake-a"); });
  expect(deviceLabel()).toBe(ADD);
  await act(async () => { await enablePlanPush("fake-device", "web", "fake-a"); });
  expect(deviceLabel()).toBe(REMOVE);
  await act(async () => { forgetDeletedAccountPlanPush("fake-a"); });
  expect(deviceLabel()).toBe(ADD);
});

it("follows changes from another tab after local toggles and storage removal", async () => {
  await start(null);
  await finishSetup();
  const key = "pubmax:plan-push-binding";
  const binding = JSON.parse(localStorage.getItem(key)!);
  async function changeInOtherTab(enabled: boolean): Promise<void> {
    await act(async () => {
      localStorage.setItem(key, JSON.stringify({ ...binding, enabled }));
      window.dispatchEvent(new StorageEvent("storage", { key }));
    });
  }
  await changeInOtherTab(false);
  expect(deviceLabel()).toBe(ADD);
  await changeInOtherTab(true);
  expect(deviceLabel()).toBe(REMOVE);
  await act(async () => { container.querySelectorAll("button")[1]!.click(); });
  expect(deviceLabel()).toBe(ADD);
  await changeInOtherTab(true);
  expect(deviceLabel()).toBe(REMOVE);
  await act(async () => {
    localStorage.removeItem(key);
    window.dispatchEvent(new StorageEvent("storage", { key }));
  });
  expect(deviceLabel()).toBe(ADD);
  await changeInOtherTab(true);
  expect(deviceLabel()).toBe(REMOVE);
  await act(async () => {
    localStorage.clear();
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
  });
  expect(deviceLabel()).toBe(ADD);
});

it.each([null, "fake-session-b"])("updates open settings when the active session changes to %s", async session => {
  await start(null);
  await finishSetup();
  await act(async () => { startPlanPushSession(session ? "fake-a" : null, session); });
  expect(deviceLabel()).toBe(ADD);
  await act(async () => { startPlanPushSession("fake-a", "fake-session-a"); });
  expect(deviceLabel()).toBe(REMOVE);
});

it("changes account consent without registering a device and retains it on failure", async () => {
  fixture.fetch.mockImplementation(async (_url: string, init: RequestInit) => !init.method ? Response.json({ off: true }) : Response.json({ ok: true }));
  await act(async () => { root!.render(createElement(PlanPushPref)); });
  await act(async () => { container.querySelectorAll("button")[0]!.click(); });
  expect(JSON.parse(String(fixture.fetch.mock.calls.at(-1)![1].body))).toEqual({ optOut: false });
  expect(container.querySelectorAll("button")[0]?.textContent).toBe("Turn off Plan alerts");
  fixture.fetch.mockResolvedValueOnce(new Response(null, { status: 503 }));
  await act(async () => { container.querySelectorAll("button")[0]!.click(); });
  expect(container.querySelectorAll("button")[0]?.textContent).toBe("Turn off Plan alerts");
  expect(container.textContent).toContain("Could not update Plan alerts");
});

it("retries a failed settings load", async () => {
  fixture.fetch.mockRejectedValueOnce(new Error("unavailable"));
  await act(async () => { root!.render(createElement(PlanPushPref)); });
  expect(container.querySelectorAll("button")[0]?.disabled).toBe(true);
  await act(async () => { [...container.querySelectorAll("button")].find(button => button.textContent === "Try again")!.click(); });
  expect(container.querySelectorAll("button")[0]?.disabled).toBe(false);
});

it.each(["GET", "PATCH"])("releases the body of a failed settings %s", async method => {
  const response = new Response("unavailable", { status: 503 });
  fixture.fetch.mockImplementation(async (_url: string, init: RequestInit) =>
    (init.method ?? "GET") === method ? response : Response.json({ off: false }));
  await act(async () => { root!.render(createElement(PlanPushPref)); });
  if (method === "PATCH") {
    await act(async () => { container.querySelectorAll("button")[0]!.click(); });
  }
  expect(response.bodyUsed).toBe(true);
  expect(container.textContent).toContain(method === "GET" ? "Could not load Plan alerts" : "Could not update Plan alerts");
});

it.each(["loading", "failed"])("registers a device while account settings are %s", async state => {
  const pending = Promise.withResolvers<Response>();
  fixture.fetch.mockImplementation(async (_url: string, init: RequestInit) => {
    if (init.method) return Response.json({ ok: true, generation: 0 });
    if (state === "failed") throw new Error("unavailable");
    return pending.promise;
  });
  fixture.platform = "ios";
  await act(async () => { root!.render(createElement(PlanPushPref)); });
  expect(container.querySelectorAll("button")[0]!.disabled).toBe(true);
  expect(container.querySelectorAll("button")[1]!.disabled).toBe(false);
  await act(async () => { container.querySelectorAll("button")[1]!.click(); await setupStarted.promise; });
  await finishSetup();
  expect(planPushEnabled("fake-a")).toBe(true);
});

it("requires a fresh account read after switching away and back", async () => {
  const nextRead = Promise.withResolvers<Response>();
  fixture.fetch.mockImplementation(async (_url: string, init: RequestInit) => {
    if (init.method) return Response.json({ ok: true });
    return fixture.user === "fake-a" && fixture.fetch.mock.calls.length === 1
      ? Response.json({ off: false }) : nextRead.promise;
  });
  await act(async () => { root!.render(createElement(PlanPushPref)); });
  expect(container.querySelectorAll("button")[0]!.disabled).toBe(false);
  fixture.user = "fake-b";
  await act(async () => { root!.render(createElement(PlanPushPref)); });
  fixture.user = "fake-a";
  await act(async () => { root!.render(createElement(PlanPushPref)); });
  expect(container.querySelectorAll("button")[0]!.disabled).toBe(true);
  await act(async () => { nextRead.reject(new Error("unavailable")); });
  expect(container.querySelectorAll("button")[0]!.disabled).toBe(true);
  await act(async () => { container.querySelectorAll("button")[0]!.click(); });
  expect(fixture.fetch.mock.calls.filter(([, init]) => init.method)).toHaveLength(0);
});

it.each(([null, "ios", "android"] as const).flatMap(platform => [false, true].map(rejectOnAbort => ({ platform, rejectOnAbort }))))("detaches committed $platform ownership when settings closes, rejected response: $rejectOnAbort", async ({ platform, rejectOnAbort }) => {
  const response = Promise.withResolvers<Response>();
  fixture.fetch.mockImplementation(async (_url: string, init: RequestInit) => {
    if (!init.method) return Response.json({ off: false });
    const body = JSON.parse(String(init.body));
    const input = { token: body.token, platform: body.platform };
    if (init.method === "POST") {
      await memoryPushTokenStore.writePlanOwner(input, "fake-a", body.sequence, "fake-session-a", undefined, body.generation);
      if (rejectOnAbort) init.signal?.addEventListener("abort", () => response.reject(new DOMException("Cancelled", "AbortError")), { once: true });
      return response.promise;
    }
    const result = await memoryPushTokenStore.writePlanOwner(input, null, body.sequence, undefined, body.expectedUserId, undefined, body.expectedSessionId, "fake-a", "fake-session-a");
    return Response.json(result);
  });
  await start(platform);
  await finishSetup();
  expect(fixture.fetch.mock.calls.filter(([, init]) => init.method)).toHaveLength(1);
  expect(await memoryPushTokenStore.accountTargets(["fake-a"])).toHaveLength(1);
  const request = fixture.fetch.mock.calls.find(([, init]) => init.method === "POST")![1] as RequestInit;
  await act(async () => { root!.unmount(); });
  root = null;
  await act(async () => { response.resolve(Response.json({ ok: true, generation: 0 })); });
  expect(request.signal?.aborted).toBe(true);
  expect(await memoryPushTokenStore.accountTargets(["fake-a"])).toEqual([]);
  expect(planPushEnabled("fake-a")).toBe(false);
  expect(JSON.parse(localStorage.getItem("pubmax:plan-push-binding")!)).toMatchObject({ userId: "fake-a", enabled: false });
});
