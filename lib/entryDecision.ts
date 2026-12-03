import type { Route } from "next";
import type { CityId } from "@/lib/cities";
import { mapHrefForCity, readPreferredCity } from "@/lib/cityPreference";
import { ONBOARDING_PATH } from "@/lib/firstRunRoute";
import {
  getNativeFirstRunSnapshot,
  shouldRouteNativeFirstRun,
} from "@/lib/nativeFirstRun";
import { isNativeApp } from "@/lib/nativePlatform";
import { hasConsumedSessionEntry } from "@/lib/sessionEntry";
export {
  SESSION_ENTRY_CONSUMED_KEY,
  hasConsumedSessionEntry,
  markSessionEntryConsumed,
  consumeDeepLinkBootEntry,
} from "@/lib/sessionEntry";

/** The native shell's first-run surface, resumed until Skip or Plan my night (owner-locked, issue #441).
 *  Held in a leaf so proxy.ts can read the path without this module's imports. */
export { ONBOARDING_PATH };

export type EntryContext = {
  /** Path, query and fragment at boot. Only a plain root launch is routed. */
  path: string;
  preferredCity?: CityId | null;
  /** Inside the Capacitor native shell (lib/nativePlatform.ts seam). */
  isNativeShell: boolean;
  /** Installed-PWA standalone launch (display-mode / navigator.standalone). */
  isStandaloneDisplay: boolean;
  /**
   * Native first-run per the lib/nativeFirstRun.ts gate (native shell, not
   * finished or skipped, and either an unfinished journey or no persisted
   * city preference). Always false
   * outside the native shell — the gate enforces it, and decideEntry guards
   * it again so a spurious flag can never send a PWA to onboarding.
   */
  isNativeFirstRun: boolean;
  /**
   * Whether this session's cold-start entry decision has already run (owner
   * amendment, 2026-07-21). Snapshotted from hasConsumedSessionEntry(); false
   * on the session's first arrival at "/" (the cold start), true on every later
   * arrival so an in-app home tap reaches the landing page. Fail-safe: reads
   * false when sessionStorage is absent, so we never mistake a cold start for a
   * revisit.
   */
  sessionEntryConsumed: boolean;
};

export type EntryDecision =
  | { kind: "stay"; reason: "deep-link" | "web-default" | "session-revisit" }
  | { kind: "route"; href: Route; reason: "native-first-run" | "shell-cold-start" };

/** Whether this visit runs inside a native shell or an installed PWA. */
export function isAppShell(ctx: Pick<EntryContext, "isNativeShell" | "isStandaloneDisplay">): boolean {
  return ctx.isNativeShell || ctx.isStandaloneDisplay;
}

/**
 * The single entry decision. Pure and total. `firstRunHref` stays injectable
 * for contract tests, while production always uses ONBOARDING_PATH.
 */
export function decideEntry(ctx: EntryContext, firstRunHref: Route = ONBOARDING_PATH): EntryDecision {
  if (ctx.path !== "/") return { kind: "stay", reason: "deep-link" };
  if (ctx.isNativeShell && ctx.isNativeFirstRun) {
    return { kind: "route", href: firstRunHref, reason: "native-first-run" };
  }
  // Owner amendment (2026-07-21): the cold-start decision fires once per
  // session. Once it has run, a later arrival at "/" — the in-app home tap —
  // stays on the landing page, shell or not.
  if (ctx.sessionEntryConsumed) return { kind: "stay", reason: "session-revisit" };
  if (isAppShell(ctx)) {
    const href = `${mapHrefForCity(ctx.preferredCity)}#explore` as Route;
    return { kind: "route", href, reason: "shell-cold-start" };
  }
  return { kind: "stay", reason: "web-default" };
}

// ---------------------------------------------------------------------------
// Live probes (client only; every export above stays DOM-free)
// ---------------------------------------------------------------------------

/**
 * Installed-PWA standalone launch probe. SSR-safe (false on the server).
 * Reads the same two signals lib/a2hsPrompt.ts snapshots: the display-mode
 * media query (Android/desktop installs) and navigator.standalone (iOS
 * home-screen installs, which never match the media query on older WebKit).
 */
export function isStandaloneDisplay(): boolean {
  if (typeof window === "undefined") return false;
  try {
    if (window.matchMedia?.("(display-mode: standalone)").matches) return true;
  } catch {
    // matchMedia missing/throwing — fall through to the iOS flag.
  }
  return (window.navigator as { standalone?: boolean }).standalone === true;
}

/** Snapshot the live entry context for the given boot URL path. */
export function readEntryContext(path: string): EntryContext {
  const preferredCity = readPreferredCity();
  return {
    path,
    preferredCity,
    isNativeShell: isNativeApp(),
    isStandaloneDisplay: isStandaloneDisplay(),
    isNativeFirstRun: shouldRouteNativeFirstRun(
      getNativeFirstRunSnapshot(preferredCity !== null),
    ),
    sessionEntryConsumed: hasConsumedSessionEntry(),
  };
}

/** Live first-run target — the dedicated native onboarding route. */
export function entryFirstRunHref(): Route {
  return ONBOARDING_PATH;
}
