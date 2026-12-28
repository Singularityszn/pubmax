import {
  sanitizeEvent,
  type AnalyticsEventName,
  type AnalyticsProps,
  type WeeklyMeaningfulCoreAction,
} from "@/lib/analyticsEvents";
import {
  ANONYMOUS_ANALYTICS_STORAGE_KEY,
  ANALYTICS_CONSENT_STORAGE_KEY,
  isAnalyticsConsentDecision,
  COOKIELESS_ANALYTICS_ID,
  type AnalyticsConsentDecision,
} from "@/lib/analyticsIdentity";
import {
  capturePosthogPageview,
  syncPosthogConsent,
} from "@/lib/posthogClient";
import { analyticsSurfaceFromPath } from "@/lib/analyticsSurface";
import { analyticsReferrerFromUrl } from "@/lib/analyticsPath";
import { discardBody } from "@/lib/responseBody";
import { analyticsEntryDomain } from "@/lib/analyticsEntryDomain";
import { appPlatform } from "@/lib/nativePlatform";

const ENDPOINT = "/api/events";
const VERIFIED_OUTBOX_KEY = "pubmaxx:analytics-verified-outbox:v1";
const ANALYTICS_CONSENT_CHANGE_EVENT = "pubmaxx:analytics-consent";
let inMemoryConsentDecision: AnalyticsConsentDecision | null = null;
let inMemoryConsentIsFallback = false;
const inMemoryVerifiedOutbox = new Map<string, string>();
let verifiedFlush: Promise<void> | null = null;
let verifiedFlushAbort: AbortController | null = null;
let analyticsConsentEpoch = 0;
let analyticsStorageListenerWindow: Window | null = null;
let legacyCleanupWindow: Window | null = null;

type TrackEventOptions = { deliveryToken?: string };
type AnalyticsBrowserContext = {
  entryDomain?: string;
  screenWidth?: number;
  screenHeight?: number;
  viewportWidth?: number;
  viewportHeight?: number;
  referrer?: string;
};

function abortVerifiedFlush(): void {
  analyticsConsentEpoch += 1;
  verifiedFlushAbort?.abort();
  verifiedFlushAbort = null;
  verifiedFlush = null;
}

function notifyAnalyticsConsentChange(): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new Event(ANALYTICS_CONSENT_CHANGE_EVENT));
  } catch {
    // Storage remains authoritative when Event is unavailable.
  }
}

function handleAnalyticsStorageChange(event: StorageEvent): void {
  if (event.key !== ANALYTICS_CONSENT_STORAGE_KEY && event.key !== null) return;
  abortVerifiedFlush();

  inMemoryConsentDecision = isAnalyticsConsentDecision(event.newValue) ? event.newValue : null;
  inMemoryConsentIsFallback = false;
  inMemoryVerifiedOutbox.clear();
  const allowed = analyticsCollectionAllowed();
  syncPosthogConsent(allowed);
  if (allowed) capturePosthogPageview(window.location.pathname, anonymousAnalyticsId());
  notifyAnalyticsConsentChange();
}

function ensureAnalyticsStorageListener(): void {
  if (typeof window === "undefined"
    || analyticsStorageListenerWindow === window
    || typeof window.addEventListener !== "function") return;
  window.addEventListener("storage", handleAnalyticsStorageChange);
  analyticsStorageListenerWindow = window;
}

function persistedVerifiedOutbox(): Map<string, string> {
  return new Map(inMemoryVerifiedOutbox);
}

function writeVerifiedOutbox(items: Map<string, string>): void {
  inMemoryVerifiedOutbox.clear();
  for (const [token, payload] of [...items.entries()].slice(-20)) inMemoryVerifiedOutbox.set(token, payload);
}

function clearVerifiedOutbox(): void {
  inMemoryVerifiedOutbox.clear();
}

function removeVerifiedOutboxItem(token: string): void {
  const current = persistedVerifiedOutbox();
  current.delete(token);
  writeVerifiedOutbox(current);
}

export async function flushVerifiedAnalyticsOutbox(): Promise<void> {
  if (verifiedFlush) return verifiedFlush;
  ensureAnalyticsStorageListener();
  if (typeof window === "undefined" || !analyticsCollectionAllowed()) return;
  const epoch = analyticsConsentEpoch;
  const controller = new AbortController();
  verifiedFlushAbort = controller;
  const active = () => (
    epoch === analyticsConsentEpoch
    && !controller.signal.aborted
    && analyticsCollectionAllowed()
  );
  const run = (async () => {
    if (!active()) return;
    const items = persistedVerifiedOutbox();
    for (const [token, payload] of items) {
      if (!active()) return;
      try {
        const response = await fetch(ENDPOINT, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: payload,
          keepalive: true,
          signal: controller.signal,
        });
        // The delivery answer is a header. Nothing here reads the body, so let
        // it go rather than leaving the request open on every flush.
        discardBody(response);
        if (!active()) return;
        const status = response.headers.get("x-analytics-delivery");
        if (response.ok && (status === "delivered" || status === "discard")) {
          if (!active()) return;
          removeVerifiedOutboxItem(token);
        }
      } catch { /* retain for the next mount or event */ }
    }
  })();
  verifiedFlush = run;
  void run.finally(() => {
    if (verifiedFlush === run) verifiedFlush = null;
    if (verifiedFlushAbort === controller) verifiedFlushAbort = null;
  });
  return run;
}

/** The provider hashes this sentinel into a daily estimate. It is never a browser identity. */
export function anonymousAnalyticsId(): string | null {
  return analyticsCollectionAllowed() ? COOKIELESS_ANALYTICS_ID : null;
}

/** Remove identifiers left by previous releases, without touching app or auth storage. */
function clearLegacyAnalyticsStorage(): void {
  if (legacyCleanupWindow === window) return;
  legacyCleanupWindow = window;
  for (const storageName of ["localStorage", "sessionStorage"] as const) {
    try {
      const storage = window[storageName];
      for (let index = storage.length - 1; index >= 0; index -= 1) {
        const key = storage.key(index);
        if (key && (/^ph_/.test(key) || key.startsWith("__ph_opt_in_out_")
          || [ANONYMOUS_ANALYTICS_STORAGE_KEY, VERIFIED_OUTBOX_KEY,
            "pubmaxx:last-activity-day:v1", "pubmaxx:map-load-timing-outbox:v1",
            "pubmaxx:pint-index-seen:v1"].includes(key))) {
          storage.removeItem(key);
        }
      }
      storage.removeItem(ANONYMOUS_ANALYTICS_STORAGE_KEY);
      storage.removeItem(VERIFIED_OUTBOX_KEY);
    } catch { /* storage can be blocked */ }
  }
  try {
    for (const cookie of document.cookie.split(";")) {
      const name = cookie.split("=")[0]?.trim();
      if (!name || !/^(?:ph_|__ph_opt_in_out_)/.test(name)) continue;
      const labels = window.location.hostname.split(".");
      const domains = ["", ...labels.map((_, index) => `; domain=.${labels.slice(index).join(".")}`)];
      for (const domain of domains) document.cookie = `${name}=; max-age=0; path=/${domain}`;
    }
  } catch { /* cookies can be blocked */ }
}

function readAnalyticsConsentDecision(): AnalyticsConsentDecision | null {
  if (typeof window === "undefined") return null;
  if (inMemoryConsentIsFallback) return inMemoryConsentDecision;
  try {
    const decision = window.localStorage.getItem(ANALYTICS_CONSENT_STORAGE_KEY);
    inMemoryConsentDecision = isAnalyticsConsentDecision(decision) ? decision : null;
    return inMemoryConsentDecision;
  } catch {
    inMemoryConsentIsFallback = true;
    return inMemoryConsentDecision;
  }
}

export function analyticsConsentDecision(): AnalyticsConsentDecision | null {
  if (typeof window === "undefined") return null;
  ensureAnalyticsStorageListener();
  return readAnalyticsConsentDecision();
}

export function subscribeAnalyticsConsent(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  ensureAnalyticsStorageListener();
  const handler = () => onChange();
  window.addEventListener(ANALYTICS_CONSENT_CHANGE_EVENT, handler);
  return () => {
    window.removeEventListener(ANALYTICS_CONSENT_CHANGE_EVENT, handler);
  };
}

export function setAnalyticsConsent(granted: boolean): void {
  if (typeof window === "undefined") return;
  ensureAnalyticsStorageListener();
  // Every local or cross-tab consent transition invalidates snapshots captured
  // by an older flush. Epoch checks also protect against fetch implementations
  // that resolve after abort.
  abortVerifiedFlush();
  inMemoryConsentDecision = granted ? "granted" : "denied";
  try {
    if (granted) {
      window.localStorage.setItem(ANALYTICS_CONSENT_STORAGE_KEY, "granted");
      void flushVerifiedAnalyticsOutbox();
    } else {
      window.localStorage.removeItem(ANONYMOUS_ANALYTICS_STORAGE_KEY);
      clearVerifiedOutbox();
      window.localStorage.setItem(ANALYTICS_CONSENT_STORAGE_KEY, "denied");
    }
    inMemoryConsentIsFallback = false;
  } catch {
    inMemoryConsentIsFallback = true;
    if (!granted) {
      clearVerifiedOutbox();
    }
  }
  const allowed = analyticsCollectionAllowed();
  const anonymousId = allowed ? COOKIELESS_ANALYTICS_ID : null;
  syncPosthogConsent(allowed);
  if (allowed) {
    capturePosthogPageview(window.location.pathname, anonymousId);
  }
  notifyAnalyticsConsentChange();
}

function doNotTrack(): boolean {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as Navigator & { doNotTrack?: string };
  const win = typeof window !== "undefined"
    ? (window as Window & { doNotTrack?: string })
    : undefined;
  const dnt = nav.doNotTrack ?? win?.doNotTrack;
  return dnt === "1" || dnt === "yes";
}

// posthog-js drops every event from an automated browser. The paths that send
// without the SDK drop it too. The server applies the SDK's user-agent list.
export function posthogDropsAutomatedBrowser(): boolean {
  return process.env.NEXT_PUBLIC_POSTHOG_E2E_ALLOW_BOT !== "1"
    && typeof navigator !== "undefined" && navigator.webdriver === true;
}

/**
 * One consent gate shared by product events and both pageview sinks.
 * The preference and Do Not Track apply to all visitor transports.
 */
export function analyticsCollectionAllowed(): boolean {
  if (typeof window === "undefined") return false;
  ensureAnalyticsStorageListener();
  clearLegacyAnalyticsStorage();
  if (doNotTrack()) return false;
  return readAnalyticsConsentDecision() !== "denied";
}

function analyticsBrowserContext(): AnalyticsBrowserContext {
  const context: AnalyticsBrowserContext = { entryDomain: analyticsEntryDomain() };
  const screenWidth = window.screen?.width;
  const screenHeight = window.screen?.height;
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;
  const referrer = window.document?.referrer;

  if (Number.isFinite(screenWidth)) context.screenWidth = screenWidth;
  if (Number.isFinite(screenHeight)) context.screenHeight = screenHeight;
  if (Number.isFinite(viewportWidth)) context.viewportWidth = viewportWidth;
  if (Number.isFinite(viewportHeight)) context.viewportHeight = viewportHeight;
  const safeReferrer = analyticsReferrerFromUrl(referrer, window.location.origin);
  if (safeReferrer) context.referrer = safeReferrer;
  return context;
}

/** Fire and forget. The caller has already passed `analyticsCollectionAllowed`. */
export function sendEventsBeacon(payload: string): void {
  if (typeof navigator !== "undefined" && typeof navigator.sendBeacon === "function") {
    const blob = new Blob([payload], { type: "application/json" });
    if (navigator.sendBeacon(ENDPOINT, blob)) return;
  }
  // Fallback: keepalive fetch (still fire-and-forget).
  void fetch(ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: payload,
    keepalive: true,
  }).catch(() => {});
}

/**
 * Record a product event. No-ops on the server, under Do-Not-Track, or for an
 * unknown/invalid event name. Never throws.
 */
export function trackEvent(
  name: AnalyticsEventName,
  props?: AnalyticsProps,
  options?: TrackEventOptions,
): void {
  try {
    if (typeof window === "undefined") return;
    if (!analyticsCollectionAllowed() || posthogDropsAutomatedBrowser()) return;
    const event = sanitizeEvent(name, props);
    if (!event) return;

    const anonymousId = anonymousAnalyticsId();
    if (!anonymousId) return;
    const streetRound = event.name === "street_round_interaction";
    const pathname = streetRound ? null : window.location?.pathname;
    const path = pathname?.startsWith("/plan/") ? analyticsSurfaceFromPath(pathname) : pathname;
    const payload = JSON.stringify({
      name: event.name,
      props: event.props,
      path: event.name === "guide_pub_clicked" || event.name.startsWith("pub_save_") || path?.startsWith("/invite/") ? null : path ?? null,
      anonymousId,
      analyticsConsent: true,
      context: streetRound ? undefined : analyticsBrowserContext(),
      platform: appPlatform(),
      ...(options?.deliveryToken ? { deliveryToken: options.deliveryToken } : {}),
      ts: Date.now(),
    });

    if (options?.deliveryToken) {
      if (options.deliveryToken.length > 2_000) return;
      const items = persistedVerifiedOutbox();
      items.set(options.deliveryToken, payload);
      writeVerifiedOutbox(items);
      if (verifiedFlush) {
        void verifiedFlush.then(() => flushVerifiedAnalyticsOutbox());
      } else {
        void flushVerifiedAnalyticsOutbox();
      }
      return;
    }

    sendEventsBeacon(payload);
  } catch {
    /* analytics must never break a flow */
  }
}

/**
 * Record one of the reviewed actions that qualifies a person for Weekly
 * Meaningful Pubmaxxers. Call this only beside the confirmed primary loop
 * event; keeping the roll-up separate makes the metric definition queryable
 * without treating route generation, claim steps, or passive views as value.
 */
export function trackMeaningfulCoreAction(action: WeeklyMeaningfulCoreAction, deliveryToken?: string): void {
  trackEvent("meaningful_core_action", { action }, deliveryToken ? { deliveryToken } : undefined);
}

// lane_to_plan provenance (R3)
//
// `lane_to_plan` must only count plan creations that genuinely started on a
// What's-On / Tonight lane surface — otherwise it is indistinguishable from
// `plan_created` and reports conversions that never involved a lane. Lane
// surfaces link to the composer with `?src=<lane source>` (W1 Tonight-surface
// work adds `?src=tonight-lane`); anything else yields null and the event
// stays silent. Honest zero > invented signal.

/**
 * Exact allowlist of canonical `src` tokens that count as a lane surface for
 * `lane_to_plan`. EXACT matching only — never prefix matching — so a crafted
 * link like `/plan?src=whats-on-jane.doe@example.com` can never push raw
 * query text (potential PII / free text) into telemetry. Grow this set as
 * lane surfaces ship (W1 Tonight lane, What's-On verticals).
 */
const LANE_SOURCES = new Set([
  "tonight-lane",
  "tonight-vibes",
  "landing-why",
  "whats-on-quiz",
  "whats-on-sport",
  "whats-on-deal",
  "whats-on-music",
]);

/**
 * Extract lane provenance from a location search string (e.g.
 * "?src=tonight-lane"). Returns the matched canonical token only when the
 * `src` value is EXACTLY one of the allowlisted lane sources; null otherwise
 * (missing, empty, unknown, or prefix-extended src → no event). Raw query
 * text is never forwarded into telemetry.
 */
export function laneSourceFromSearch(search: string): string | null {
  let src: string | null;
  try {
    src = new URLSearchParams(search).get("src");
  } catch {
    return null;
  }
  return src !== null && LANE_SOURCES.has(src) ? src : null;
}
