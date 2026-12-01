// @vitest-environment jsdom
import { act, createElement, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const fixture = vi.hoisted(() => ({
  platform: null as "ios" | "android" | null,
  fetch: vi.fn(),
  nativeRegister: vi.fn(),
  nativeToken: undefined as undefined | ((token: { value: string }) => void),
}));
vi.mock("@/components/auth/AuthProvider", () => ({ useAuth: () => ({ user: { id: "fake-a" } }) }));
vi.mock("@/lib/authProviderRevision", () => ({ providerOwnsSession: () => true }));
vi.mock("@/lib/deviceAccountIdentity", () => ({ deviceAccountOwner: () => "fake-a" }));
vi.mock("@/lib/authedFetch", () => ({ authedActionFetch: fixture.fetch }));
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
import { planPushEnabled, startPlanPushSession } from "@/lib/planPushRegistration";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null;
let container: HTMLDivElement;
let subscription: ReturnType<typeof Promise.withResolvers<PushSubscription>>;
let setupStarted: ReturnType<typeof Promise.withResolvers<void>>;
const fakeSubscription = { toJSON: () => ({
  endpoint: "https://fcm.googleapis.com/fcm/send/fake-plan-device",
  keys: { p256dh: "A".repeat(87), auth: "B".repeat(22) },
}) } as PushSubscription;

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  startPlanPushSession(null);
  startPlanPushSession("fake-a", "fake-session-a");
  fixture.fetch.mockReset().mockResolvedValue(Response.json({ ok: true, generation: 1 }));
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
  expect(fixture.fetch).not.toHaveBeenCalled();
  expect(planPushEnabled("fake-a")).toBe(false);
});

it.each([null, "ios", "android"] as const)("enables %s Plan alerts while settings stays open", async platform => {
  await start(platform);
  await finishSetup();
  expect(planPushEnabled("fake-a")).toBe(true);
  expect(container.querySelector("button")?.textContent).toBe("Turn off Plan alerts");
  expect(fixture.fetch).toHaveBeenCalledOnce();
  await act(async () => { container.querySelector("button")!.click(); });
  expect(planPushEnabled("fake-a")).toBe(false);
  expect(container.querySelector("button")?.textContent).toBe("Turn on Plan alerts");
});

it.each([null, "ios", "android"] as const)("aborts an in-flight %s registration when settings closes", async platform => {
  const response = Promise.withResolvers<Response>();
  fixture.fetch.mockReturnValue(response.promise);
  await start(platform);
  await finishSetup();
  expect(fixture.fetch).toHaveBeenCalledOnce();
  const request = fixture.fetch.mock.calls[0]![1] as RequestInit;
  await act(async () => { root!.unmount(); });
  root = null;
  await act(async () => { response.resolve(Response.json({ ok: true })); });
  expect(request.signal?.aborted).toBe(true);
  expect(planPushEnabled("fake-a")).toBe(false);
});
