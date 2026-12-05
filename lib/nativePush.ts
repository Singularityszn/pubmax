// Registration scopes are defined in docs/WEB_PUSH.md. Keep the plugin import
// dynamic and behind the native-platform check.

import { normalizeHandle } from "@/lib/handleNormalize";
import { navigateNativeBrowser } from "@/lib/nativeNavigation";
import { isNativeApp, nativePlatform } from "@/lib/nativePlatform";
import { isCrewId } from "@/lib/socialCrewId";

const APP_ORIGIN = "https://pubmaxxing.com";
const REGISTRATION_TIMEOUT_MS = 15_000;
const PUSH_PATHS = ["/tonight", "/plan"] as const;
const PUSH_PATH_PREFIXES = ["/plan/"] as const;
const MESSAGE_PUSH_PATH = /^\/messages\/(?:[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}|c\d+)$/i;
const PROFILE_PUSH_PREFIX = "/u/";
const CREW_PUSH_PREFIX = "/social/crews/";

type NativePushNotification = {
  data?: Record<string, unknown>;
};

/** Both native shells use the same registration seam. Capacitor returns APNs
 * tokens on iOS and FCM registration tokens on Android. */
export function nativePushRegistrationSupported(): boolean {
  const platform = nativePlatform();
  return platform === "ios" || platform === "android";
}

/** Convert a server-owned notification target to a safe internal app path. */
export function nativePushNavigationPath(
  notification: NativePushNotification,
): string | null {
  const rawPath = notification.data?.url;
  if (typeof rawPath !== "string" || !rawPath.startsWith("/") || rawPath.startsWith("//")) {
    return null;
  }
  try {
    const url = new URL(rawPath, APP_ORIGIN);
    if (url.origin !== APP_ORIGIN) return null;
    if (rawPath === url.pathname && MESSAGE_PUSH_PATH.test(rawPath)) return rawPath;
    if (url.pathname.startsWith(PROFILE_PUSH_PREFIX)) {
      const handle = url.pathname.slice(PROFILE_PUSH_PREFIX.length);
      return handle && handle === normalizeHandle(handle) && rawPath === url.pathname ? rawPath : null;
    }
    if (url.pathname.startsWith(CREW_PUSH_PREFIX)) {
      if (!isCrewId(url.pathname.slice(CREW_PUSH_PREFIX.length))) return null;
      if (rawPath === url.pathname) return rawPath;
      const invitation = url.searchParams.get("invitation");
      return isCrewId(invitation) && rawPath === `${url.pathname}?invitation=${invitation}` ? rawPath : null;
    }
    const allowed =
      PUSH_PATHS.some((path) => url.pathname === path) ||
      PUSH_PATH_PREFIXES.some((prefix) => url.pathname.startsWith(prefix));
    if (!allowed) return null;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return null;
  }
}

async function postToken(token: string): Promise<boolean> {
  const platform = nativePlatform();
  if (!platform) return false;
  try {
    const response = await fetch("/api/push-tokens", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, platform }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * The persistence callback selects the registry so private registrations do
 * not enter public broadcasts. Without a callback, registration is public.
 */
export async function registerNativePushWithPermissionRequest(
  requestPermission: boolean,
  saveToken?: (token: string) => Promise<boolean>,
): Promise<boolean> {
  if (!isNativeApp() || !nativePushRegistrationSupported()) return false;
  const listenerRemovers: Array<() => Promise<void>> = [];
  let timeout: ReturnType<typeof setTimeout> | undefined;
  try {
    const { PushNotifications } = await import("@capacitor/push-notifications");
    let permission = await PushNotifications.checkPermissions();
    if (
      requestPermission &&
      (permission.receive === "prompt" || permission.receive === "prompt-with-rationale")
    ) {
      permission = await PushNotifications.requestPermissions();
    }
    if (permission.receive !== "granted") return false;

    let settled = false;
    let settleRegistration: (registered: boolean) => void = () => {};
    const registrationOutcome = new Promise<boolean>((resolve) => {
      settleRegistration = (registered) => {
        if (settled) return;
        settled = true;
        resolve(registered);
      };
    });

    const registrationListener = await PushNotifications.addListener("registration", (token) => {
      if (settled) return;
      if (!token.value) {
        settleRegistration(false);
        return;
      }
      void (saveToken ? saveToken(token.value) : postToken(token.value)).then(settleRegistration).catch(() => settleRegistration(false));
    });
    listenerRemovers.push(() => registrationListener.remove());

    const errorListener = await PushNotifications.addListener("registrationError", () => {
      settleRegistration(false);
    });
    listenerRemovers.push(() => errorListener.remove());

    timeout = setTimeout(() => settleRegistration(false), REGISTRATION_TIMEOUT_MS);
    void PushNotifications.register().catch(() => settleRegistration(false));
    return await registrationOutcome;
  } catch {
    return false;
  } finally {
    if (timeout) clearTimeout(timeout);
    await Promise.allSettled(listenerRemovers.map((remove) => remove()));
  }
}

const ACCOUNT_PUSH_KINDS: ReadonlySet<unknown> = new Set(["message", "follow", "host_rsvp", "plan_update", "crew_join_request", "crew_invitation"]);
// Android's tray reports a delivered alert's tag (its thread id) and not its
// data, so each account alert is also known by the thread id it is sent with.
const ACCOUNT_PUSH_TAG = /^(?:follows|plans|(?:message|host-rsvp|crew|crew-invite):.*)$/;

/** Without a conversation, clears every account alert, as on sign-out. */
export async function clearDeliveredNativeMessagePush(signal: AbortSignal, conversationId?: string): Promise<void> {
  if (!nativePushRegistrationSupported()) return;
  const { PushNotifications } = await import("@capacitor/push-notifications");
  if (signal.aborted) return;
  const { notifications } = await PushNotifications.getDeliveredNotifications();
  const messages = notifications.filter(item => conversationId
    ? item.tag === `message:${conversationId}` || item.data?.url === `/messages/${encodeURIComponent(conversationId)}`
    : ACCOUNT_PUSH_KINDS.has(item.data?.kind) || (typeof item.tag === "string" && ACCOUNT_PUSH_TAG.test(item.tag)));
  if (!signal.aborted && messages.length) await PushNotifications.removeDeliveredNotifications({ notifications: messages });
}

/** Public-alert opt-in. Call only after an explicit user action. */
export function registerNativePush(): Promise<boolean> {
  return registerNativePushWithPermissionRequest(true);
}

/** Refresh an already-enabled device registration at native shell boot. This
 * recovers rotated APNs and FCM tokens without showing a permission dialog. */
export function refreshNativePushRegistration(): Promise<boolean> {
  return registerNativePushWithPermissionRequest(false, async token => {
    const saved = await postToken(token);
    const platform = nativePlatform();
    if (platform) await (await import("@/lib/planPushRegistration")).refreshPlanPush(token, platform);
    return saved;
  });
}

export function refreshNativePlanPushRegistration(): Promise<boolean> {
  return registerNativePushWithPermissionRequest(false, async token => {
    const platform = nativePlatform();
    return platform ? (await import("@/lib/planPushRegistration")).refreshPlanPush(token, platform) : false;
  });
}

/**
 * Route native notification taps. This listener attaches at shell boot, not
 * when permission is requested, so cold and warm taps work in later sessions.
 */
export async function activateNativePushNavigation(
  navigate: (path: string) => void = navigateNativeBrowser,
): Promise<() => void> {
  if (!isNativeApp()) return () => {};

  let removeListener: (() => Promise<void>) | undefined;
  try {
    const { PushNotifications } = await import("@capacitor/push-notifications");
    const listener = await PushNotifications.addListener(
      "pushNotificationActionPerformed",
      ({ notification }) => {
        const path = nativePushNavigationPath(notification);
        if (path) navigate(path);
      },
    );
    removeListener = () => listener.remove();
    return () => {
      void removeListener?.();
      removeListener = undefined;
    };
  } catch {
    void removeListener?.();
    return () => {};
  }
}

export function registerNativePlanPush(saveToken: (token: string) => Promise<boolean>): Promise<boolean> {
  return registerNativePushWithPermissionRequest(true, saveToken);
}
