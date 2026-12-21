import { after } from "next/server";
import { posthogVisitorHeaders } from "@/lib/posthogVisitor.server";

import { currentAnalyticsAttributionProps } from "@/lib/analyticsAttribution.mjs";
import type { EntryDomain } from "@/lib/analyticsEntryDomain";
import type { AnalyticsEvent } from "@/lib/analyticsEvents";
import { isAnonymousAnalyticsId } from "@/lib/analyticsIdentity";
import { analyticsReferrerProperties } from "@/lib/analyticsPath";
import type { AppPlatform } from "@/lib/nativePlatform";

const POSTHOG_EU_CAPTURE_URL = "https://eu.i.posthog.com/capture/";
const POSTHOG_TIMEOUT_MS = 1_500;
// Every event this app sends names its sender, so none lands in PostHog with
// no $lib. The browser SDK stamps its own ("web"); a named product event
// relayed by /api/events and a server-originated event each say which they are.
const POSTHOG_EVENTS_RELAY_LIB = "pubmaxx-events-relay";
const POSTHOG_SERVER_LIB = "pubmaxx-server";

function posthogProjectToken(): string {
  return process.env.POSTHOG_PROJECT_API_KEY?.trim()
    || process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN?.trim()
    || "";
}

export function isPosthogConfigured(): boolean {
  return Boolean(posthogProjectToken());
}

function coarseCurrentUrl(origin: string, path: string): URL | null {
  try {
    const url = new URL(path, origin);
    return url.origin === origin ? url : null;
  } catch {
    return null;
  }
}

export async function capturePosthogEvent(input: {
  event: AnalyticsEvent;
  path: string | null;
  anonymousId: unknown;
  analyticsConsent: unknown;
  /** The request's own origin; with `path` it forms the coarse $current_url. */
  origin?: string;
  clientIp?: string;
  userAgent?: string;
  platform?: AppPlatform;
  entryDomain?: EntryDomain;
  referrer?: string;
  screenWidth?: number;
  screenHeight?: number;
  viewportWidth?: number;
  viewportHeight?: number;
  insertId?: string;
}): Promise<boolean> {
  const apiKey = posthogProjectToken();
  if (!apiKey || input.analyticsConsent !== true || !isAnonymousAnalyticsId(input.anonymousId)) return false;
  if (!input.clientIp || !input.userAgent || !input.origin) return false;
  const currentUrl = input.origin && input.path ? coarseCurrentUrl(input.origin, input.path) : null;

  try {
    const response = await fetch(POSTHOG_EU_CAPTURE_URL, {
      method: "POST",
      headers: { "content-type": "application/json", ...posthogVisitorHeaders(input.clientIp, input.userAgent) },
      redirect: "error",
      body: JSON.stringify({
        api_key: apiKey,
        event: input.event.name,
        properties: {
          ...input.event.props,
          ...currentAnalyticsAttributionProps(),
          path: input.path,
          distinct_id: input.anonymousId,
          $lib: POSTHOG_EVENTS_RELAY_LIB,
          // After the event props, so no prop can claim another platform.
          ...(input.platform ? { platform: input.platform } : {}),
          ...(input.entryDomain ? { entry_domain: input.entryDomain } : {}),
          $cookieless_mode: true,
          $process_person_profile: false,
          $host: new URL(input.origin).host,
          // The same coarse surface path a browser $pageview carries, never the
          // raw path, so web analytics can place the event on its page.
          ...(currentUrl
            ? { $current_url: currentUrl.href, $pathname: input.path }
            : {}),
          ...(input.clientIp ? { $ip: input.clientIp } : {}),
          ...(input.userAgent ? { $raw_user_agent: input.userAgent } : {}),
          ...analyticsReferrerProperties(input.referrer, input.origin),
          ...(input.screenWidth ? { $screen_width: input.screenWidth } : {}),
          ...(input.screenHeight ? { $screen_height: input.screenHeight } : {}),
          ...(input.viewportWidth ? { $viewport_width: input.viewportWidth } : {}),
          ...(input.viewportHeight ? { $viewport_height: input.viewportHeight } : {}),
          ...(input.insertId ? { $insert_id: input.insertId } : {}),
        },
        timestamp: new Date().toISOString(),
      }),
      cache: "no-store",
      signal: AbortSignal.timeout(POSTHOG_TIMEOUT_MS),
    });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Fire-and-forget one server-originated event under a fixed server distinct id,
 * with no person profile. The caller owns which properties are safe to send.
 * Inside a request scope the bounded send is handed to `after`, so a serverless
 * function stays alive until it lands; outside one (a process hook, a test)
 * `after` throws and the started promise is the whole of it.
 */
export function capturePosthogServerEvent(input: {
  event: string;
  distinctId: string;
  properties: Record<string, unknown>;
}): void {
  const apiKey = posthogProjectToken();
  if (!apiKey) return;

  const sent = fetch(POSTHOG_EU_CAPTURE_URL, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      api_key: apiKey,
      event: input.event,
      properties: {
        ...input.properties,
        ...currentAnalyticsAttributionProps(),
        distinct_id: input.distinctId,
        $lib: POSTHOG_SERVER_LIB,
        $process_person_profile: false,
      },
      timestamp: new Date().toISOString(),
    }),
    cache: "no-store",
    signal: AbortSignal.timeout(POSTHOG_TIMEOUT_MS),
  }).then(() => undefined, () => undefined);
  try {
    after(sent);
  } catch {
    /* No request scope to hang it on; the send above still runs. */
  }
}
