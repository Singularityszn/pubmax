import type {
  CaptureResult,
  PostHogConfig,
} from "posthog-js";
import {
  isAnonymousAnalyticsId,
} from "@/lib/analyticsIdentity";
import { analyticsCollectionAllowed } from "@/lib/analytics";
import { afterAnalyticsStartup } from "@/lib/analyticsStartup";
import { isPasswordRecoveryUrl } from "@/lib/passwordRecovery";
import {
  analyticsPageviewSurfaceFromPath,
  analyticsReferrerFromUrl,
  analyticsUrlWithoutQuery,
} from "@/lib/analyticsPath";
import { currentAnalyticsAttributionProps } from "@/lib/analyticsAttribution.mjs";
import {
  MAP_LOAD_TIMING_EVENT,
  sanitizeMapLoadTimingProps,
  type MapLoadTimingProps,
} from "@/lib/mapLoadTimingEvent";

const SAFE_EXCEPTION_TYPES = new Set([
  "AggregateError",
  "DOMException",
  "Error",
  "EvalError",
  "RangeError",
  "ReferenceError",
  "SyntaxError",
  "TypeError",
  "URIError",
]);
const CAMPAIGN_KEYS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"] as const;
const campaign: Record<string, string> = {};
const STANDARD_BROWSER_PROPERTIES = new Set([
  "token",
  "distinct_id",
  "$cookieless_mode",
  "$process_person_profile",
  "$device_id",
  "$browser",
  "$browser_version",
  "$os",
  "$os_version",
  "$device",
  "$device_type",
  "$raw_user_agent",
  "$screen_height",
  "$screen_width",
  "$viewport_height",
  "$viewport_width",
  "$current_url",
  "$host",
  "$pathname",
  "$referrer",
  "$referring_domain",
  "$initial_referrer",
  "$initial_referring_domain",
  "$lib",
  "$lib_version",
  // posthog-js stamps the api_host here whenever it is not a PostHog domain,
  // and PostHog's "reverse proxy detected" health check reads exactly this
  // property. Dropping it made the project report no proxy although every
  // browser event already went through /ingest. Its value is "/ingest".
  "$lib_custom_api_host",
  "$insert_id",
  "$time",
  "$session_id",
  "$window_id",
]);
const WEB_VITAL_METRICS = ["CLS", "FCP", "INP", "LCP"] as const;
const WEB_VITAL_RATINGS = new Set(["good", "needs-improvement", "poor"]);
type SdkClient = (typeof import("posthog-js"))["default"];
type PostHogClient = SdkClient & { kd?: SdkClient["_requestQueue"]; xd?: SdkClient["_retryQueue"] };
type PendingPageview = {
  pathname: string;
  anonymousId: string;
  skipPreviousEngagement?: boolean;
  at: number;
};

const MAX_PENDING_PAGEVIEWS = 32;
let client: PostHogClient | null = null;
let clientLoad: Promise<PostHogClient | null> | null = null;
let consentRevision = 0;
let initialized = false;
let consentAllowedNow = false;
let captureEnabled = false;
let dispatchGateInstalled = false;
let sdkGateFailed = false;
let cancelStartup: (() => void) | null = null;
let earlyExitInstalled = false;
const pendingPageviews: PendingPageview[] = [];
// One map visit sends one timing event; a visit that ends before the SDK has
// loaded keeps only its own, so the queue cannot grow.
type PendingMapLoadTiming = { timing: MapLoadTimingProps; at: number };
let pendingMapLoadTiming: PendingMapLoadTiming | null = null;
let lastObservedPageviewPathname: string | null = null;
let skipPreviousEngagement = false;

function campaignValue(value: unknown): string | null {
  return typeof value === "string" && /^[a-z0-9][a-z0-9._-]{0,99}$/i.test(value) ? value : null;
}

function rememberCampaign(): void {
  if (typeof window === "undefined") return;
  const search = new URLSearchParams(window.location.search);
  for (const key of CAMPAIGN_KEYS) {
    const value = campaignValue(search.get(key));
    if (value) campaign[key] = value;
  }
}

function flushEarlyPageviews(): void {
  if (initialized || sdkGateFailed || !consentAllowedNow || !analyticsCollectionAllowed()) return;
  const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();
  if (!token || !pendingPageviews.length) return;
  const now = Date.now();
  const batch = pendingPageviews.splice(0).flatMap((view) => {
    if (Math.floor(view.at / 86_400_000) !== Math.floor(now / 86_400_000)) return [];
    const clean = sanitizePosthogEvent({
      uuid: "", event: "$pageview", properties: {
        token, distinct_id: view.anonymousId, $pubmaxx_anonymous_id: view.anonymousId,
        $cookieless_mode: true, $process_person_profile: false,
        $host: window.location.host, $raw_user_agent: navigator.userAgent,
        $pathname: view.pathname, $current_url: `${window.location.origin}${view.pathname}`,
        $referrer: document.referrer, $lib: "pubmaxx-early-exit",
        $screen_width: window.screen?.width, $screen_height: window.screen?.height,
        $viewport_width: window.innerWidth, $viewport_height: window.innerHeight,
      },
    });
    return clean ? [{ event: clean.event, properties: clean.properties, timestamp: new Date(view.at).toISOString() }] : [];
  });
  if (!batch.length) return;
  const body = JSON.stringify({ api_key: token, batch });
  try {
    if (navigator.sendBeacon?.("/ingest/e/", new Blob([body], { type: "application/json" }))) return;
  } catch { /* try keepalive below */ }
  void fetch("/ingest/e/", { method: "POST", headers: { "content-type": "application/json" }, body, keepalive: true }).catch(() => {});
}

function installEarlyExit(): void {
  if (earlyExitInstalled || typeof document === "undefined" || typeof window === "undefined") return;
  earlyExitInstalled = true;
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushEarlyPageviews();
  });
  window.addEventListener("pagehide", flushEarlyPageviews);
}

const POSTHOG_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function engagementSurface(pathname: unknown): string | null {
  if (typeof pathname !== "string" || /^(?:\/activity|\/messages|\/u|\/you|\/profile|\/account|\/settings|\/login|\/signin|\/auth)(?:\/|$)/.test(pathname)) return null;
  return analyticsPageviewSurfaceFromPath(pathname);
}

/** Keep only SDK page correlation, seconds and scroll proportions. */
function pageEngagementProperties(properties: CaptureResult["properties"]): CaptureResult["properties"] {
  const result: CaptureResult["properties"] = {};
  if (typeof properties.$pageview_id === "string" && POSTHOG_UUID.test(properties.$pageview_id)) {
    result.$pageview_id = properties.$pageview_id;
  }
  const durationMs = Number(properties.$prev_pageview_duration) * 1000;
  const dayElapsedMs = Date.now() % 86_400_000;
  if (durationMs > dayElapsedMs) return result;
  const previous = engagementSurface(properties.$prev_pageview_pathname);
  if (!previous || properties.$pubmaxx_skip_previous_engagement === true) return result;
  if (typeof properties.$prev_pageview_id !== "string" || !POSTHOG_UUID.test(properties.$prev_pageview_id)) return result;
  result.$prev_pageview_id = properties.$prev_pageview_id;
  result.$prev_pageview_pathname = previous;
  const duration = properties.$prev_pageview_duration;
  if (typeof duration === "number" && Number.isFinite(duration) && duration >= 0 && duration <= 86_400) {
    result.$prev_pageview_duration = duration;
  }
  for (const dimension of ["last_scroll", "max_scroll", "last_content", "max_content"]) {
    const key = `$prev_pageview_${dimension}_percentage`;
    const value = properties[key];
    if (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1) result[key] = value;
  }
  return result;
}

function safeExceptionType(value: unknown): string {
  return typeof value === "string" && SAFE_EXCEPTION_TYPES.has(value)
    ? value
    : "Error";
}

/**
 * The coarse surface a crash happened on, in the closed pageview vocabulary.
 * Falls back to the current URL's path when the SDK did not attach $pathname.
 */
function exceptionSurface(properties: CaptureResult["properties"]): string | null {
  const fromPathname = analyticsPageviewSurfaceFromPath(properties.$pathname);
  if (fromPathname) return fromPathname;
  const currentUrl = analyticsUrlWithoutQuery(properties.$current_url);
  if (!currentUrl) return null;
  try {
    return analyticsPageviewSurfaceFromPath(new URL(currentUrl).pathname);
  } catch {
    return null;
  }
}

/**
 * Error tracking fingerprints a crash on its type and message, so a constant
 * message collapses every crash of one JS type into a single issue that can
 * never be told apart. The message stays redacted, and carries the coarse
 * surface instead: two crashes on different surfaces stay separate issues,
 * and no user text, URL or stack frame leaves the browser to do it.
 */
function redactedExceptionValue(surface: string | null): string {
  return surface ? `Redacted (${surface})` : "Redacted";
}

function standardBrowserProperties(
  properties: CaptureResult["properties"],
  pathname?: string,
): CaptureResult["properties"] {
  const standard: CaptureResult["properties"] = {
    ...Object.fromEntries(
      Object.entries(properties).filter(([name]) =>
        STANDARD_BROWSER_PROPERTIES.has(name)),
    ),
    // The same two dimensions the server sender stamps on a named event
    // (lib/analyticsAttribution.mjs), so ONE filter tells a preview or a test
    // journey from a drinker's real night across both transports. The SDK
    // already sends $host; a named event never can.
    ...currentAnalyticsAttributionProps(),
  };
  for (const key of CAMPAIGN_KEYS) {
    const value = campaignValue(properties[key] ?? campaign[key]);
    if (value) standard[key] = value;
  }
  for (const metric of WEB_VITAL_METRICS) {
    const valueKey = `$web_vitals_${metric}_value`;
    const eventKey = `$web_vitals_${metric}_event`;
    const value = properties[valueKey];
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0) continue;
    standard[valueKey] = value;

    const rawEvent = properties[eventKey];
    if (!rawEvent || typeof rawEvent !== "object" || Array.isArray(rawEvent)) continue;
    const event = rawEvent as Record<string, unknown>;
    if (
      event.name !== metric
      || event.value !== value
      || typeof event.rating !== "string"
      || !WEB_VITAL_RATINGS.has(event.rating)
    ) continue;
    standard[eventKey] = {
      name: metric,
      value,
      rating: event.rating,
    };
  }
  const currentUrl = analyticsUrlWithoutQuery(properties.$current_url);
  if (pathname) {
    standard.$pathname = pathname;
    if (currentUrl) {
      standard.$current_url = new URL(pathname, currentUrl).toString();
    } else {
      delete standard.$current_url;
    }
  }
  for (const name of ["$referrer", "$initial_referrer"] as const) {
    const url = analyticsReferrerFromUrl(properties[name], currentUrl);
    if (url) standard[name] = url;
    else delete standard[name];
  }
  return standard;
}

/**
 * Browser SDK owns explicit pageviews, page exits, standard web vitals, and scrubbed
 * exception counts. Its before-send hook is a closed system-event registry:
 * DOM autocapture and custom product events are rejected here.
 *
 * Product events stay on trackEvent -> /api/events, where registry, consent,
 * and DNT are rechecked.
 */
function allowedBrowserSurface(event: CaptureResult): boolean {
  const rawPath = event.properties.$pathname;
  if (typeof rawPath === "string" && /^(?:\/account|\/settings|\/login|\/signin|\/auth|\/admin)(?:\/|$)/.test(rawPath)) return false;
  if (typeof event.properties.$current_url === "string" && isPasswordRecoveryUrl(event.properties.$current_url)) return false;
  if (typeof rawPath === "string" && /^(?:\/activity|\/messages|\/u|\/you|\/profile)(?:\/|$)/.test(rawPath) && event.event !== "$pageview") return false;
  return true;
}

export function sanitizePosthogEvent(event: CaptureResult | null): CaptureResult | null {
  if (!event) return null;
  if (!allowedBrowserSurface(event)) return null;

  if (event.event === "$pageview") {
    const distinctId = event.properties.$pubmaxx_anonymous_id;
    const rawPathname = event.properties.$pathname;
    const pathname = safeBrowserPageviewPath(rawPathname)
      ? analyticsPageviewSurfaceFromPath(rawPathname)
      : null;
    if (!isAnonymousAnalyticsId(distinctId) || !pathname) return null;
    if (event.properties.distinct_id !== distinctId) return null;

    return {
      uuid: event.uuid,
      event: "$pageview",
      ...(event.timestamp ? { timestamp: event.timestamp } : {}),
      properties: {
        ...standardBrowserProperties(event.properties, pathname),
        ...(engagementSurface(rawPathname) ? pageEngagementProperties(event.properties) : {}),
        distinct_id: distinctId,
        $pathname: pathname,
      },
    };
  }

  if (event.event === "$pageleave") {
    const distinctId = event.properties.distinct_id;
    const pathname = engagementSurface(event.properties.$pathname);
    const engagement = pageEngagementProperties(event.properties);
    if (!isAnonymousAnalyticsId(distinctId) || !pathname || !engagement.$prev_pageview_id) return null;
    return {
      uuid: event.uuid,
      event: "$pageleave",
      ...(event.timestamp ? { timestamp: event.timestamp } : {}),
      properties: {
        ...standardBrowserProperties(event.properties, String(engagement.$prev_pageview_pathname)),
        ...engagement,
      },
    };
  }

  if (event.event === "$web_vitals") {
    const distinctId = event.properties.distinct_id;
    const rawPathname = event.properties.$pathname;
    const pathname = typeof rawPathname === "string"
      ? analyticsPageviewSurfaceFromPath(rawPathname)
      : null;
    if (!isAnonymousAnalyticsId(distinctId) || !pathname) return null;
    return {
      uuid: event.uuid,
      event: "$web_vitals",
      ...(event.timestamp ? { timestamp: event.timestamp } : {}),
      properties: standardBrowserProperties(event.properties, pathname),
    };
  }

  if (event.event === MAP_LOAD_TIMING_EVENT) {
    const distinctId = event.properties.distinct_id;
    if (!isAnonymousAnalyticsId(distinctId)) return null;
    const timing = sanitizeMapLoadTimingProps(event.properties);
    if (!timing) return null;
    const known = timing.surface.startsWith("/");
    const properties = standardBrowserProperties(
      event.properties,
      known ? timing.surface : undefined,
    );
    // An unnamed surface keeps no URL at all rather than a raw path.
    if (!known) {
      delete properties.$current_url;
      delete properties.$pathname;
    }
    return {
      uuid: event.uuid,
      event: MAP_LOAD_TIMING_EVENT,
      ...(event.timestamp ? { timestamp: event.timestamp } : {}),
      properties: { ...properties, ...timing },
    };
  }

  if (event.event !== "$exception") return null;

  const distinctId = event.properties.distinct_id;
  if (!isAnonymousAnalyticsId(distinctId)) return null;

  const rawExceptions = event.properties.$exception_list;
  if (!Array.isArray(rawExceptions) || rawExceptions.length === 0) return null;

  const surface = exceptionSurface(event.properties);
  const exceptionList = rawExceptions.slice(0, 8).map((exception) => ({
    type: safeExceptionType(
      exception && typeof exception === "object"
        ? (exception as Record<string, unknown>).type
        : undefined,
    ),
    value: redactedExceptionValue(surface),
  }));
  const properties = standardBrowserProperties(event.properties);
  delete properties.$current_url;
  delete properties.$pathname;
  delete properties.$referrer;
  delete properties.$initial_referrer;
  if (surface) properties.$pathname = surface;

  return {
    uuid: event.uuid,
    event: "$exception",
    ...(event.timestamp ? { timestamp: event.timestamp } : {}),
    properties: {
      ...properties,
      distinct_id: distinctId,
      $exception_list: exceptionList,
    },
  };
}

function safeBrowserPageviewPath(value: unknown): value is string {
  return (
    typeof value === "string"
    && !value.includes("?")
    && !value.includes("#")
  );
}

export const posthogBrowserConfig = {
  api_host: "/ingest",
  ui_host: "https://eu.posthog.com",
  defaults: "2026-01-30",
  capture_exceptions: true,
  autocapture: false,
  rageclick: false,
  capture_pageview: false,
  // The SDK puts route-exit measurements on the next explicit pageview and
  // sends the final pageleave by beacon. before_send bounds both shapes.
  capture_pageleave: true,
  capture_performance: true,
  // Replay, heatmaps, surveys, identify and flags stay off: the privacy page
  // promises none of them, and before_send would drop their events anyway.
  // __tests__/posthogSdkBoundary.test.ts proves it against the real SDK.
  capture_heatmaps: false,
  capture_dead_clicks: false,
  disable_session_recording: true,
  disable_surveys: true,
  disable_product_tours: true,
  disable_conversations: true,
  disable_external_dependency_loading: false,
  // One /ingest request per flush instead of one per event: a page view, its
  // $web_vitals and any $exception share a request, and each request is a
  // billed function invocation through app/ingest/[...path]/route.ts.
  request_batching: true,
  cookieless_mode: "always",
  persistence: "memory",
  disable_persistence: true,
  // SDK attribution also reads click IDs. Only our bounded labels enter memory.
  save_campaign_params: false,
  save_referrer: true,
  opt_in_site_apps: false,
  person_profiles: "never",
  // No feature-flag request, which before_send never sees, and no URL
  // fragment in captured URLs, including the initial person properties.
  advanced_disable_flags: true,
  disable_capture_url_hashes: true,
  opt_out_capturing_by_default: false,
  opt_out_persistence_by_default: true,
  // PostHog drops HeadlessChrome before before_send. Production browser tests
  // use an inert public token and opt out of that SDK filter so they can prove
  // the real transport path. Production builds never set this flag.
  ...(process.env.NEXT_PUBLIC_POSTHOG_E2E_ALLOW_BOT === "1"
    ? { opt_out_useragent_filter: true }
    : {}),
  respect_dnt: true,
  before_send: (event) => dispatchGateInstalled && consentAllowedNow && analyticsCollectionAllowed() ? sanitizePosthogEvent(event) : null,
} satisfies Partial<PostHogConfig>;

function loadPosthogClient(): Promise<PostHogClient | null> {
  if (client) return Promise.resolve(client);
  if (!clientLoad) {
    clientLoad = import("posthog-js")
      .then(({ default: loadedClient }) => {
        client = loadedClient;
        return loadedClient;
      })
      .catch(() => null)
      .finally(() => {
        clientLoad = null;
      });
  }
  return clientLoad;
}

function installDispatchGate(loadedClient: PostHogClient, token: string): boolean {
  if (typeof loadedClient._send_request !== "function") return false;
  const send = loadedClient._send_request.bind(loadedClient);
  // Pinned 1.456.4 distribution names its request/retry queues kd/xd.
  // The real-SDK test guards this boundary and upgrades.
  const guardedSend: PostHogClient["_send_request"] = (request) => {
    if (!dispatchGateInstalled || !consentAllowedNow || !analyticsCollectionAllowed()) return;
    if (typeof loadedClient.kd?.unload !== "function" || !("xd" in loadedClient) || loadedClient.xd !== undefined) {
      sdkGateFailed = true;
      consentAllowedNow = false;
      captureEnabled = false;
      return;
    }
    const rows = Array.isArray(request.data) ? request.data : [request.data];
    const today = new Date().toISOString().slice(0, 10);
    if (rows.some((row) => row?.timestamp && new Date(row.timestamp).toISOString().slice(0, 10) !== today)) return;
    send(request);
  };
  loadedClient._send_request = guardedSend;
  loadedClient.init(token, { ...posthogBrowserConfig, capture_pageleave: false, capture_exceptions: false, capture_performance: false });
  if (loadedClient._send_request !== guardedSend || typeof loadedClient.kd?.unload !== "function" || typeof loadedClient.xd?.retriableRequest !== "function") return false;
  loadedClient.xd = undefined;
  dispatchGateInstalled = true;
  return true;
}

export function syncPosthogConsent(consentAllowed: boolean): void {
  const revision = ++consentRevision;
  cancelStartup?.();
  cancelStartup = null;
  consentAllowedNow = consentAllowed;
  captureEnabled = false;
  skipPreviousEngagement = true;
  if (!consentAllowed) {
    pendingPageviews.length = 0;
    pendingMapLoadTiming = null;
    lastObservedPageviewPathname = null;
    for (const key of CAMPAIGN_KEYS) delete campaign[key];
    if (typeof client?.kd?.unload === "function") client.kd.unload();
    if (initialized) client?.set_config({ capture_pageleave: false, capture_exceptions: false, capture_performance: false });
    return;
  }

  const token = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim();
  if (!token || sdkGateFailed) return;
  rememberCampaign();
  installEarlyExit();

  cancelStartup = afterAnalyticsStartup(() => {
    void loadPosthogClient().then((loadedClient) => {
      if (!loadedClient || revision !== consentRevision) return;
      if (!initialized) {
        if (!installDispatchGate(loadedClient, token)) {
          sdkGateFailed = true;
          consentAllowedNow = false;
          return;
        }
        initialized = true;
      }
      if (revision !== consentRevision) return;
      // Cookieless always ignores the SDK consent APIs. Our before_send gate
      // checks the current preference, including a cross-tab withdrawal.
      loadedClient.set_config({ capture_pageleave: true, capture_exceptions: true, capture_performance: true });
      loadedClient.reset(true);
      captureEnabled = true;
      const pageviews = pendingPageviews.splice(0);
      for (const [index, pageview] of pageviews.entries()) {
        if (Math.floor(pageview.at / 86_400_000) !== Math.floor(Date.now() / 86_400_000)) continue;
        loadedClient.capture("$pageview", {
          $pathname: pageview.pathname,
          $pubmaxx_anonymous_id: pageview.anonymousId,
          // Replayed views cannot measure earlier routes' scroll or duration.
          ...((pageview.skipPreviousEngagement || index > 0) ? { $pubmaxx_skip_previous_engagement: true } : {}),
        });
      }
      const pending = pendingMapLoadTiming;
      pendingMapLoadTiming = null;
      if (pending && Math.floor(pending.at / 86_400_000) === Math.floor(Date.now() / 86_400_000)) loadedClient.capture(MAP_LOAD_TIMING_EVENT, pending.timing);

    }).catch(() => undefined);
  });
}

/**
 * Send one map visit's field timing through the browser SDK. Silent without
 * analytics consent; before_send rebuilds the closed shape again. A visit that
 * ends as the page is hidden goes by beacon so the tail is not lost on exit,
 * and one that ends before the SDK has loaded stays in this document only.
 */
export function capturePosthogMapLoadTiming(
  props: MapLoadTimingProps,
  options: { beacon?: boolean } = {},
): void {
  if (!consentAllowedNow) return;
  const timing = sanitizeMapLoadTimingProps(props);
  if (!timing) return;
  if (!initialized || !client || !captureEnabled) {
    pendingMapLoadTiming = { timing, at: Date.now() };
    return;
  }
  client.capture(
    MAP_LOAD_TIMING_EVENT,
    timing,
    options.beacon ? { transport: "sendBeacon" } : undefined,
  );
}

export function capturePosthogPageview(pathname: string, anonymousId: string | null): void {
  if (
    !safeBrowserPageviewPath(pathname)
    || !isAnonymousAnalyticsId(anonymousId)
    || !consentAllowedNow
  ) return;

  if (pathname === lastObservedPageviewPathname) return;
  lastObservedPageviewPathname = pathname;

  const analyticsSurface = analyticsPageviewSurfaceFromPath(pathname);
  if (!analyticsSurface) {
    skipPreviousEngagement = true;
    return;
  }
  const skipPrevious = skipPreviousEngagement;
  skipPreviousEngagement = false;

  if (!initialized || !client || !captureEnabled) {
    if (pendingPageviews.length >= MAX_PENDING_PAGEVIEWS) {
      pendingPageviews.splice(1, 1);
    }
    pendingPageviews.push({
      pathname: analyticsSurface,
      anonymousId,
      ...(skipPrevious ? { skipPreviousEngagement: true } : {}),
      at: Date.now(),
    });
    return;
  }

  client.capture("$pageview", {
    $pathname: analyticsSurface,
    $pubmaxx_anonymous_id: anonymousId,
    ...(skipPrevious ? { $pubmaxx_skip_previous_engagement: true } : {}),
  });
}

export function initializePosthog(consentAllowed: boolean): void {
  syncPosthogConsent(consentAllowed);
}
