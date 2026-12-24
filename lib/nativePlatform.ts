// Native-shell detection seam. The Capacitor iOS wrap loads pubmaxxing.com in
// a WKWebView and injects a `window.Capacitor` bridge before any page script
// runs; on the plain web (and during SSR) that global is absent. This module is
// the ONLY place that global is probed — every native-vs-web branch goes
// through isNativeApp() so the rest of the codebase never touches Capacitor
// directly (see also lib/nativeCamera.ts / lib/nativePush.ts for plugin seams).

type CapacitorBridge = {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
};

function bridge(): CapacitorBridge | undefined {
  try {
    if (typeof window === "undefined") return undefined;
    return (window as { Capacitor?: CapacitorBridge }).Capacitor;
  } catch {
    return undefined;
  }
}

/** True only inside the Capacitor native shell. SSR-safe (false on the server). */
export function isNativeApp(): boolean {
  return bridge()?.isNativePlatform?.() === true;
}

/** "ios" | "android" inside the shell, null on the web / server. */
export function nativePlatform(): "ios" | "android" | null {
  if (!isNativeApp()) return null;
  const platform = bridge()?.getPlatform?.();
  return platform === "ios" || platform === "android" ? platform : null;
}

/** True inside PubMaxx for Business on macOS and Windows (desktop/). The shell sets this global before any page script. */
export function isDesktopApp(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** Where an analytics event came from. A closed, coarse vocabulary, never an identity. */
export type AppPlatform = "web" | "ios" | "android";

// capacitor.config.ts appends this marker to the shell's user agent on both platforms.
const APP_USER_AGENT_MARKER = "PUBMAXXING-App";

export function isAppPlatform(value: unknown): value is AppPlatform {
  return value === "web" || value === "ios" || value === "android";
}

/** The shell ships only for iOS and Android, so a marked agent that is not Android is iOS (an iPad can say Macintosh). */
export function appPlatformFromUserAgent(userAgent: string | null | undefined): AppPlatform {
  if (!userAgent?.includes(APP_USER_AGENT_MARKER)) return "web";
  return /\bAndroid\b/i.test(userAgent) ? "android" : "ios";
}

/** The native bridge first, then the shell's user-agent marker. "web" on the server. */
export function appPlatform(): AppPlatform {
  const native = nativePlatform();
  if (native) return native;
  try {
    return appPlatformFromUserAgent(typeof navigator === "undefined" ? null : navigator.userAgent);
  } catch {
    return "web";
  }
}
