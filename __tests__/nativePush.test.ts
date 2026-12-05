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
  refreshNativePushRegistration,
  refreshNativePlanPushRegistration,
  registerNativePush,
} from "@/lib/nativePush";

const crewPath = "/social/crews/8791e573-c548-4176-813e-641c4bafd783";
const invitationPath = `${crewPath}?invitation=b791e573-c548-4176-813e-641c4bafd784`;

let onRegistration: ((token: { value: string }) => void) | undefined;
let onRegistrationError: (() => void) | undefined;

beforeEach(() => {
  onRegistration = undefined;
  onRegistrationError = undefined;
  isNativeApp.mockReturnValue(true);
  nativePlatform.mockReturnValue("ios");
  checkPermissions.mockResolvedValue({ receive: "granted" });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 204 })));
  removeListener.mockResolvedValue(undefined);
  addListener.mockImplementation(async (event, callback) => {
    if (event === "registration") onRegistration = callback;
    if (event === "registrationError") onRegistrationError = callback;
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

describe("registerNativePush", () => {
  it("is a no-op outside the native shell", async () => {
    isNativeApp.mockReturnValue(false);

    await expect(registerNativePush()).resolves.toBe(false);

    expect(checkPermissions).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });

  it("registers Android through the Capacitor FCM bridge", async () => {
    nativePlatform.mockReturnValue("android");

    await expect(registerNativePush()).resolves.toBe(true);

    expect(checkPermissions).toHaveBeenCalledOnce();
    expect(addListener).toHaveBeenCalledWith("registration", expect.any(Function));
    expect(register).toHaveBeenCalledOnce();
    expect(removeListener).toHaveBeenCalledTimes(2);
  });

  it("requests prompted permission and stops when it is denied", async () => {
    checkPermissions.mockResolvedValue({ receive: "prompt" });
    requestPermissions.mockResolvedValue({ receive: "denied" });

    await expect(registerNativePush()).resolves.toBe(false);

    expect(requestPermissions).toHaveBeenCalledOnce();
    expect(addListener).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });

  it("registers after prompted permission is granted", async () => {
    checkPermissions.mockResolvedValue({ receive: "prompt" });
    requestPermissions.mockResolvedValue({ receive: "granted" });

    await expect(registerNativePush()).resolves.toBe(true);

    expect(requestPermissions).toHaveBeenCalledOnce();
    expect(addListener).toHaveBeenCalledWith("registration", expect.any(Function));
    expect(register).toHaveBeenCalledOnce();
  });

  it("requests Android permission again when rationale is available", async () => {
    nativePlatform.mockReturnValue("android");
    checkPermissions.mockResolvedValue({ receive: "prompt-with-rationale" });
    requestPermissions.mockResolvedValue({ receive: "granted" });

    await expect(registerNativePush()).resolves.toBe(true);

    expect(requestPermissions).toHaveBeenCalledOnce();
    expect(addListener).toHaveBeenCalledWith("registration", expect.any(Function));
    expect(register).toHaveBeenCalledOnce();
  });

  it("posts delivered tokens with the native platform", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);

    await expect(registerNativePush()).resolves.toBe(true);

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(fetch).toHaveBeenCalledWith("/api/push-tokens", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: "device-token", platform: "ios" }),
    });
  });

  it("posts Android registrations as Android targets", async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", fetch);
    nativePlatform.mockReturnValue("android");

    await expect(registerNativePush()).resolves.toBe(true);

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(fetch).toHaveBeenCalledWith("/api/push-tokens", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: "device-token", platform: "android" }),
    });
  });

  it("returns false when Capacitor reports a registration error", async () => {
    register.mockImplementation(async () => {
      onRegistrationError?.();
    });

    await expect(registerNativePush()).resolves.toBe(false);

    expect(addListener).toHaveBeenCalledWith("registrationError", expect.any(Function));
    expect(removeListener).toHaveBeenCalledTimes(2);
  });

  it("times out when Capacitor registration never settles", async () => {
    vi.useFakeTimers();
    register.mockImplementation(() => new Promise<void>(() => {}));

    const outcome = registerNativePush();
    await vi.advanceTimersByTimeAsync(15_000);

    await expect(Promise.race([outcome, Promise.resolve("still-pending")]))
      .resolves.toBe(false);
    expect(removeListener).toHaveBeenCalledTimes(2);
  });

  it("refreshes an enabled device token without requesting permission", async () => {
    await expect(refreshNativePushRegistration()).resolves.toBe(true);

    expect(requestPermissions).not.toHaveBeenCalled();
    expect(register).toHaveBeenCalledOnce();
    expect(removeListener).toHaveBeenCalledTimes(2);
    expect(refreshPlanPush).toHaveBeenCalledWith("device-token", "ios");
  });

  it.each(["ios", "android"])("refreshes Plan-only ownership on %s without enabling public pushes", async platform => {
    nativePlatform.mockReturnValue(platform);
    refreshPlanPush.mockResolvedValueOnce(true);
    await expect(refreshNativePlanPushRegistration()).resolves.toBe(true);
    expect(requestPermissions).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(refreshPlanPush).toHaveBeenCalledWith("device-token", platform);
  });

  it("does not open the permission dialog during a boot refresh", async () => {
    checkPermissions.mockResolvedValue({ receive: "prompt" });

    await expect(refreshNativePushRegistration()).resolves.toBe(false);

    expect(requestPermissions).not.toHaveBeenCalled();
    expect(addListener).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });

  it("does not register when the native platform is unavailable", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    nativePlatform.mockReturnValue(null);

    await expect(registerNativePush()).resolves.toBe(false);

    expect(addListener).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("does not report success when token delivery cannot be persisted", async () => {
    const fetch = vi.fn().mockRejectedValue(new Error("offline"));
    vi.stubGlobal("fetch", fetch);

    await expect(registerNativePush()).resolves.toBe(false);

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  });

  it("fails soft when the native push plugin throws", async () => {
    checkPermissions.mockRejectedValue(new Error("plugin unavailable"));

    await expect(registerNativePush()).resolves.toBe(false);

    expect(addListener).not.toHaveBeenCalled();
    expect(register).not.toHaveBeenCalled();
  });
});

describe("clearDeliveredNativeMessagePush", () => {
  const account = ["message", "follow", "host_rsvp", "plan_update", "crew_join_request", "crew_invitation"]
    .map(kind => ({ id: kind, data: { kind, url: "/plan" } }));
  const publicAlert = { id: "night", data: { kind: "night_signal_live", url: "/tonight" } };

  it("clears every account alert from the tray on departure and keeps public alerts", async () => {
    getDeliveredNotifications.mockResolvedValue({ notifications: [...account, publicAlert] });
    await clearDeliveredNativeMessagePush(new AbortController().signal);
    expect(removeDeliveredNotifications).toHaveBeenCalledExactlyOnceWith({ notifications: account });
  });

  it("clears every account alert on Android, where the tray reports the tag and not the kind", async () => {
    const tagged = ["message:c1", "follows", "host-rsvp:plan-1", "plans", "crew:crew-1", "crew-invite:invite-1"]
      .map(tag => ({ id: tag, tag, data: {} }));
    const publicTagged = ["night-signals", "daily-brief", "price-alert"].map(tag => ({ id: tag, tag, data: {} }));
    getDeliveredNotifications.mockResolvedValue({ notifications: [...tagged, ...publicTagged] });
    await clearDeliveredNativeMessagePush(new AbortController().signal);
    expect(removeDeliveredNotifications).toHaveBeenCalledExactlyOnceWith({ notifications: tagged });
  });

  it("clears only the open conversation when one is named", async () => {
    const thread = { id: "thread", tag: "message:c1", data: { kind: "message", url: "/messages/c1" } };
    getDeliveredNotifications.mockResolvedValue({ notifications: [...account, thread] });
    await clearDeliveredNativeMessagePush(new AbortController().signal, "c1");
    expect(removeDeliveredNotifications).toHaveBeenCalledExactlyOnceWith({ notifications: [thread] });
  });
});

describe("nativePushNavigationPath", () => {
  it.each([
    [{ data: { url: "/tonight" } }, "/tonight"],
    [{ data: { url: "/plan/abc?from=push#crew" } }, "/plan/abc?from=push#crew"],
    [{ data: { url: "/messages/8791e573-c548-4176-813e-641c4bafd783" } }, "/messages/8791e573-c548-4176-813e-641c4bafd783"],
  ])("accepts a safe internal notification target", (notification, expected) => {
    expect(nativePushNavigationPath(notification)).toBe(expected);
  });

  it.each([
    {},
    { data: {} },
    { data: { url: "https://evil.example/tonight" } },
    { data: { url: "//evil.example/tonight" } },
    { data: { url: "/admin" } },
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
  it("is a plugin-free no-op outside the native shell", async () => {
    isNativeApp.mockReturnValue(false);

    const cleanup = await activateNativePushNavigation(vi.fn());
    cleanup();

    expect(addListener).not.toHaveBeenCalled();
  });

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

  it("fails soft when the push plugin cannot attach", async () => {
    addListener.mockRejectedValue(new Error("plugin unavailable"));

    await expect(activateNativePushNavigation(vi.fn())).resolves.toEqual(
      expect.any(Function),
    );
  });
});
