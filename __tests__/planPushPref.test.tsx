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
  fixture.fetch.mockReset().mockImplementation(async (_url: string, init: RequestInit) => init.method ? Response.json({ ok: true, generation: init.method === "POST" ? 0 : 1 }) : Response.json({ off: false, messageEnabled: false }));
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
  await act(async () => { container.querySelector("button")!.click(); await setupStarted.promise; });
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

it.each([null, "ios", "android"] as const)("enables %s Plan alerts while settings stays open", async platform => {
  await start(platform);
  await finishSetup();
  expect(planPushEnabled("fake-a")).toBe(true);
  expect(container.querySelector("button")?.textContent).toBe("Turn off Plan alerts");
  expect(fixture.fetch.mock.calls.filter(([, init]) => init.method)).toHaveLength(1);
  await act(async () => { container.querySelector("button")!.click(); });
  expect(planPushEnabled("fake-a")).toBe(false);
  expect(container.querySelector("button")?.textContent).toBe("Turn on Plan alerts");
});

it("updates open settings after binding changes elsewhere in the same tab", async () => {
  await act(async () => { root!.render(createElement(PlanPushPref)); });
  expect(container.querySelector("button")?.textContent).toBe("Turn on Plan alerts");
  await act(async () => { await enablePlanPush("fake-device", "web", "fake-a"); });
  expect(container.querySelector("button")?.textContent).toBe("Turn off Plan alerts");
  await act(async () => { await releasePlanPush("fake-a"); });
  expect(container.querySelector("button")?.textContent).toBe("Turn on Plan alerts");
  await act(async () => { await enablePlanPush("fake-device", "web", "fake-a"); });
  expect(container.querySelector("button")?.textContent).toBe("Turn off Plan alerts");
  await act(async () => { forgetDeletedAccountPlanPush("fake-a"); });
  expect(container.querySelector("button")?.textContent).toBe("Turn on Plan alerts");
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
  expect(container.querySelector("button")?.textContent).toBe("Turn on Plan alerts");
  await changeInOtherTab(true);
  expect(container.querySelector("button")?.textContent).toBe("Turn off Plan alerts");
  await act(async () => { container.querySelector("button")!.click(); });
  expect(container.querySelector("button")?.textContent).toBe("Turn on Plan alerts");
  await changeInOtherTab(true);
  expect(container.querySelector("button")?.textContent).toBe("Turn off Plan alerts");
  await act(async () => {
    localStorage.removeItem(key);
    window.dispatchEvent(new StorageEvent("storage", { key }));
  });
  expect(container.querySelector("button")?.textContent).toBe("Turn on Plan alerts");
  await changeInOtherTab(true);
  expect(container.querySelector("button")?.textContent).toBe("Turn off Plan alerts");
  await act(async () => {
    localStorage.clear();
    window.dispatchEvent(new StorageEvent("storage", { key: null }));
  });
  expect(container.querySelector("button")?.textContent).toBe("Turn on Plan alerts");
});

it.each([null, "fake-session-b"])("updates open settings when the active session changes to %s", async session => {
  await start(null);
  await finishSetup();
  await act(async () => { startPlanPushSession(session ? "fake-a" : null, session); });
  expect(container.querySelector("button")?.textContent).toBe("Turn on Plan alerts");
  await act(async () => { startPlanPushSession("fake-a", "fake-session-a"); });
  expect(container.querySelector("button")?.textContent).toBe("Turn off Plan alerts");
});

it.each(([null, "ios", "android"] as const).flatMap(platform => [false, true].map(rejectOnAbort => ({ platform, rejectOnAbort }))))("detaches committed $platform ownership when settings closes, rejected response: $rejectOnAbort", async ({ platform, rejectOnAbort }) => {
  const response = Promise.withResolvers<Response>();
  fixture.fetch.mockImplementation(async (_url: string, init: RequestInit) => {
    if (!init.method) return Response.json({ off: false, messageEnabled: false });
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

 it("offers device registration alongside account opt-out", async () => {
  fixture.fetch.mockImplementation(async (_url: string, init: RequestInit) => init.method ? Response.json({ ok: true, generation: 0 }) : Response.json({ off: false, messageEnabled: true }));
  await act(async () => { root!.render(createElement(PlanPushPref)); });
  expect([...container.querySelectorAll("button")].map(button => button.textContent)).toEqual(["Turn off Plan alerts", "Turn on alerts on this device"]);
});

it("disables actions when another account cannot load its settings", async () => {
  await act(async () => { root!.render(createElement(PlanPushPref)); });
  fixture.user = "fake-b";
  fixture.fetch.mockRejectedValueOnce(new Error("unavailable"));
  await act(async () => { root!.render(createElement(PlanPushPref)); });
  expect(container.querySelector("button")?.disabled).toBe(true);
});
