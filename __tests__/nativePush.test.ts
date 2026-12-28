import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  addListener,
  checkPermissions,
  getDeliveredNotifications,
  isNativeApp,
  nativePlatform,
  register,
  removeDeliveredNotifications,
  removeListener,
  requestPermissions,
  refreshPlanPush,
} = vi.hoisted(() => ({
  addListener: vi.fn(),
  checkPermissions: vi.fn(),
  getDeliveredNotifications: vi.fn(),
  isNativeApp: vi.fn(),
  nativePlatform: vi.fn(),
  register: vi.fn(),
  removeDeliveredNotifications: vi.fn(),
  removeListener: vi.fn(),
  requestPermissions: vi.fn(),
  refreshPlanPush: vi.fn().mockResolvedValue(false),
}));

vi.mock("@/lib/nativePlatform", () => ({ isNativeApp, nativePlatform }));
vi.mock("@/lib/planPushRegistration", () => ({ refreshPlanPush }));
vi.mock("@capacitor/push-notifications", () => ({
  PushNotifications: {
    addListener,
    checkPermissions,
    getDeliveredNotifications,
    register,
    removeDeliveredNotifications,
    requestPermissions,
  },
}));

import {
  activateNativePushNavigation,
  clearDeliveredNativeMessagePush,
  nativePushNavigationPath,
  refreshNativePlanPushRegistration,
  registerNativePlanPush,
} from "@/lib/nativePush";

const crewPath = "/social/crews/8791e573-c548-4176-813e-641c4bafd783";
const invitationPath = `${crewPath}?invitation=b791e573-c548-4176-813e-641c4bafd784`;

let onRegistration: ((token: { value: string }) => void) | undefined;
const saveToken = vi.fn<(token: string) => Promise<boolean>>();
const registerAccountPush = () => registerNativePlanPush(saveToken);

beforeEach(() => {
  onRegistration = undefined;
  isNativeApp.mockReturnValue(true);
  nativePlatform.mockReturnValue("ios");
  checkPermissions.mockResolvedValue({ receive: "granted" });
  saveToken.mockResolvedValue(true);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
  removeListener.mockResolvedValue(undefined);
  addListener.mockImplementation(async (event, callback) => {
    if (event === "registration") onRegistration = callback;
    return { remove: removeListener };
  });
  register.mockImplementation(async () => {
    onRegistration?.({ value: "device-token" });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe("registerNativePlanPush", () => {
  it("registers Android through the Capacitor FCM bridge", async () => {
    nativePlatform.mockReturnValue("android");

    await expect(registerAccountPush()).resolves.toBe(true);

    expect(checkPermissions).toHaveBeenCalledOnce();
    expect(addListener).toHaveBeenCalledWith("registration", expect.any(Function));
    expect(register).toHaveBeenCalledOnce();
    expect(removeListener).toHaveBeenCalledTimes(2);
  });

  it("registers after prompted permission is granted", async () => {
    checkPermissions.mockResolvedValue({ receive: "prompt" });
    requestPermissions.mockResolvedValue({ receive: "granted" });

    await expect(registerAccountPush()).resolves.toBe(true);

    expect(requestPermissions).toHaveBeenCalledOnce();
    expect(addListener).toHaveBeenCalledWith("registration", expect.any(Function));
    expect(register).toHaveBeenCalledOnce();
  });

  it("hands the delivered token to the account registry and never to the public one", async () => {
    await expect(registerAccountPush()).resolves.toBe(true);

    expect(saveToken).toHaveBeenCalledExactlyOnceWith("device-token");
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["ios", "android"])("refreshes Plan-only ownership on %s without enabling public pushes", async platform => {
    nativePlatform.mockReturnValue(platform);
    refreshPlanPush.mockResolvedValueOnce(true);
    await expect(refreshNativePlanPushRegistration()).resolves.toBe(true);
    expect(requestPermissions).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(refreshPlanPush).toHaveBeenCalledWith("device-token", platform);
  });
});

describe("clearDeliveredNativeMessagePush", () => {
  const account = ["price_alert", "message", "follow", "host_rsvp", "plan_update", "crew_join_request", "crew_invitation"]
    .map(kind => ({ id: kind, data: { kind, url: "/plan" } }));
  const publicAlert = { id: "night", data: { kind: "night_signal_live", url: "/tonight" } };

  it("clears every account alert from the tray on departure and keeps public alerts", async () => {
    getDeliveredNotifications.mockResolvedValue({ notifications: [...account, publicAlert] });
    await clearDeliveredNativeMessagePush(new AbortController().signal);
    expect(removeDeliveredNotifications).toHaveBeenCalledExactlyOnceWith({ notifications: account });
  });

  it("clears every account alert on Android, where the tray reports the tag and not the kind", async () => {
    const tagged = ["price-alert", "message:c1", "follows", "host-rsvp:plan-1", "plans", "crew:crew-1", "crew-invite:invite-1"]
      .map(tag => ({ id: tag, tag, data: {} }));
    const publicTagged = ["night-signals", "daily-brief"].map(tag => ({ id: tag, tag, data: {} }));
    getDeliveredNotifications.mockResolvedValue({ notifications: [...tagged, ...publicTagged] });
    await clearDeliveredNativeMessagePush(new AbortController().signal);
    expect(removeDeliveredNotifications).toHaveBeenCalledExactlyOnceWith({ notifications: tagged });
  });
});

describe("nativePushNavigationPath", () => {
  it.each([
    {},
    { data: {} },
    { data: { url: "https://evil.example/tonight" } },
    { data: { url: "//evil.example/tonight" } },
    { data: { url: "/admin" } },
    { data: { url: "/map?sel=venue-1" } },
    { data: { kind: "price_alert", url: "/map?sel=venue-1&sel=venue-2" } },
    { data: { kind: "price_alert", url: "/map?sel=venue-1#access_token=x" } },
    { data: { kind: "price_alert", url: "/map?sel=venue-%2Fadmin" } },
    { data: { kind: "price_alert", url: "/plan" } },
    { data: { url: "/auth/callback#access_token=secret" } },
    { data: { url: "/messages/c1/extra" } },
    { data: { url: "/messages/c1%2fextra" } },
    { data: { url: "/messages/c1?next=/admin" } },
    { data: { url: "/u/new_follower/people/followers" } },
    { data: { url: "/u/new%2ffollower" } },
    { data: { url: "/u/new_follower?next=/admin" } },
    { data: { url: "/plan/../u/new_follower" } },
    { data: { url: `${crewPath}/edit` } },
    { data: { url: `${crewPath}?invitation=invalid` } },
    { data: { url: `${invitationPath}&next=//evil.example` } },
    { data: { url: `${invitationPath}&invitation=b791e573-c548-4176-813e-641c4bafd784` } },
    { data: { url: `${invitationPath}#access_token=secret` } },
  ])("rejects a missing, external, or unsupported notification target", (notification) => {
    expect(nativePushNavigationPath(notification)).toBeNull();
  });
});

describe("activateNativePushNavigation", () => {
  it("routes notification taps and removes its listener", async () => {
    const remove = vi.fn().mockResolvedValue(undefined);
    let onAction: ((event: { notification: { data?: Record<string, unknown> } }) => void) | undefined;
    addListener.mockImplementation(async (event, callback) => {
      if (event === "pushNotificationActionPerformed") onAction = callback;
      return { remove };
    });
    const navigate = vi.fn();

    const cleanup = await activateNativePushNavigation(navigate);
    onAction?.({ notification: { data: { url: "/tonight" } } });
    onAction?.({ notification: { data: { url: "https://evil.example/tonight" } } });

    expect(navigate).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith("/tonight");
    cleanup();
    expect(remove).toHaveBeenCalledOnce();
  });

  it("opens the thread from a retained cold tap and a later warm tap", async () => {
    const direct = "/messages/c1";
    const group = "/messages/c2";
    let tap: ((event: { notification: { data: { url: string } } }) => void) | undefined;
    addListener.mockImplementation(async (_event, callback) => {
      tap = callback;
      callback({ notification: { data: { url: direct } } });
      return { remove: removeListener };
    });
    const navigate = vi.fn();

    const cleanup = await activateNativePushNavigation(navigate);
    tap?.({ notification: { data: { url: group } } });

    expect(navigate.mock.calls).toEqual([[direct], [group]]);
    cleanup();
  });

  it.each([
    ["price_alert", "/map?sel=venue-h1l4vl"],
    ["price_alert", "/map?sel=venue-uk-n7777211385"],
    ["follow", "/u/new_follower"],
    ["host_rsvp", "/plan/8791e573-c548-4176-813e-641c4bafd783"],
    ["host_rsvp", crewPath],
    ["plan_update", "/plan/8791e573-c548-4176-813e-641c4bafd783"],
    ["crew_invitation", invitationPath],
    ["crew_join_request", crewPath],
    ["crew_join_accepted", crewPath],
  ])("opens the destination for a %s notification", async (kind, url) => {
    addListener.mockImplementation(async (_event, callback) => {
      callback({ notification: { data: { kind, url } } });
      return { remove: removeListener };
    });
    const navigate = vi.fn();

    const cleanup = await activateNativePushNavigation(navigate);

    expect(navigate.mock.calls).toEqual([[url]]);
    cleanup();
  });
});
