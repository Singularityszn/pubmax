// Closed product-event relay. The browser preference and DNT gate collection.
// The provider hashes the original visitor context into a daily estimate.
// Raw addresses and user agents pass to PostHog without entering our logs.

import { isIP } from "node:net";
import { currentAnalyticsAttribution } from "@/lib/analyticsAttribution.mjs";
import { safeEntryDomain } from "@/lib/analyticsEntryDomain";
import { sanitizeEvent } from "@/lib/analyticsEvents";
import { analyticsReferrerFromUrl } from "@/lib/analyticsPath";
import { analyticsSurfaceFromPath } from "@/lib/analyticsSurface";
import { isAnonymousAnalyticsId } from "@/lib/analyticsIdentity";
import { boundedText } from "@/lib/boundedRequest.server";
import { isEventsRateLimited } from "@/lib/eventsRateLimit";
import { appPlatformFromUserAgent, isAppPlatform } from "@/lib/nativePlatform";
import { capturePosthogEvent, isPosthogConfigured } from "@/lib/posthogServer";
import { posthogDropsUserAgent, posthogUserAgent } from "@/lib/posthogVisitor.server";
import { clientIp } from "@/lib/supabase";
import { analyticsReceiptStore } from "@/lib/analyticsReceiptStore";
import { analyticsDeliveryTokenDigest, verifyAnalyticsDeliveryToken } from "@/lib/verifiedAnalytics.server";
import { recordVenueCount } from "@/lib/venueDailyCounts.server";
import { isTrustedSigningKeyUnavailableError, trustedSigningKey } from "@/lib/trustedSigningKey.server";

export const runtime = "nodejs";

// Beacon payloads are tiny; anything larger is not one of ours.
const MAX_BODY_BYTES = 6_000;
const MAX_BROWSER_DIMENSION = 32_768;

function noContent(delivery?: "delivered" | "retry" | "discard"): Response {
  return new Response(null, {
    status: 204,
    headers: {
      "cache-control": "no-store",
      ...(delivery ? { "x-analytics-delivery": delivery } : {}),
    },
  });
}

function requiresVerifiedDelivery(name: string, props: Record<string, string | number | boolean>): boolean {
  return name === "plan_draft_saved"
    || name === "plan_accepted"
    || name === "crew_committed"
    || name === "crew_arrived"
    || name === "plan_completed"
    || (name === "meaningful_core_action" && ["plan_accepted", "plan_completed"].includes(String(props.action)));
}

function safeDimension(value: unknown): number | undefined {
  return typeof value === "number"
    && Number.isInteger(value)
    && value > 0
    && value <= MAX_BROWSER_DIMENSION
    ? value
    : undefined;
}

function safeReferrer(value: unknown, currentUrl: string): string | undefined {
  return analyticsReferrerFromUrl(value, currentUrl) ?? undefined;
}

function safeClientIp(request: Request): string | undefined {
  const value = clientIp(request);
  return isIP(value) ? value : undefined;
}

export async function POST(req: Request): Promise<Response> {
  try {
    // Server-side Do Not Track: the client beacon (lib/analytics.ts) already
    // checks navigator.doNotTrack before sending, but a direct POST (curl,
    // a script, a replay) bypasses a client-only check. Honor the header
    // itself so DNT is enforced at the trust boundary, not just in the UI.
    if (req.headers.get("dnt") === "1") return noContent();
    if (posthogDropsUserAgent(req.headers.get("user-agent"))) return noContent();

    // Every bad-input path below returns 204, never 4xx/429 — same fail-soft
    // convention as the rest of this route. A 429 would (a) hand an attacker
    // a signal to back off and retry slower rather than just stop, and (b)
    // the client fire-and-forgets the beacon anyway, so there's no one home
    // to read a status code.
    if (await isEventsRateLimited(req)) return noContent();

    // A bounded read: the cap is checked while the body streams in, so an
    // oversized POST is dropped after 6 KB rather than buffered whole.
    let raw: string;
    try {
      raw = await boundedText(req, MAX_BODY_BYTES);
    } catch {
      return noContent();
    }

    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return noContent();
    }
    if (!body || typeof body !== "object") return noContent();

    // A pub count is its own message. It never reaches the log line or PostHog.
    if ("venueCount" in body) {
      if ((body as { analyticsConsent?: unknown }).analyticsConsent === true) await recordVenueCount(body.venueCount);
      return noContent();
    }

    const { name, props, path, anonymousId, analyticsConsent, deliveryToken, context, platform } = body as {
      name?: unknown;
      props?: unknown;
      path?: unknown;
      anonymousId?: unknown;
      analyticsConsent?: unknown;
      deliveryToken?: unknown;
      context?: unknown;
      platform?: unknown;
    };
    if (typeof name !== "string") return noContent();

    const event = sanitizeEvent(
      name,
      props && typeof props === "object" ? (props as Record<string, unknown>) : undefined,
    );
    if (!event) return noContent();
    // The enabled preference is required for every destination, including logs.
    if (analyticsConsent !== true || !isAnonymousAnalyticsId(anonymousId)) {
      return noContent();
    }

    // Coarse path only (own-origin pathname), no query, capped - never a URL
    // that could carry a token.
    const safePath = analyticsSurfaceFromPath(path);
    const browserContext = context && typeof context === "object"
      ? context as Record<string, unknown>
      : {};
    const verified = requiresVerifiedDelivery(event.name, event.props);
    if (verified) {
      try {
        trustedSigningKey();
      } catch (error) {
        // Configuration loss is retryable: do not tell the browser to discard
        // a token that may be valid again once the same secret is restored.
        if (isTrustedSigningKeyUnavailableError(error)) return noContent("retry");
        throw error;
      }
    }
    const delivery = verified ? verifyAnalyticsDeliveryToken(deliveryToken, event) : null;
    if (verified && !delivery) return noContent("discard");
    if (delivery) {
      const claim = await analyticsReceiptStore().claim({
        eventId: delivery.eventId,
        tokenDigest: analyticsDeliveryTokenDigest(String(deliveryToken)),
        eventName: event.name,
      });
      if (claim === "delivered") return noContent("delivered");
      if (claim !== "claimed") return noContent(claim === "conflict" ? "discard" : "retry");
    }

    // Structured, PII-free log line. Server owns the timestamp. It carries the
    // same lane and build the provider is sent, so a log read during a release
    // says which deployment it is reading (lib/analyticsAttribution.mjs).
    const attribution = currentAnalyticsAttribution();
    console.log(
      `[pubmax-analytics] ${JSON.stringify({
        name: event.name,
        props: event.props,
        path: safePath,
        environment: attribution.environment,
        release: attribution.release,
        ts: new Date().toISOString(),
      })}`,
    );

    // Awaiting a short, bounded request keeps delivery reliable in serverless
    // runtimes. Ordinary events stay fire-and-forget; verified outcomes retain
    // their outbox item when the provider asks for a retry.
    const forwarded = await capturePosthogEvent({
      event,
      path: safePath,
      anonymousId,
      analyticsConsent,
      origin: new URL(req.url).origin,
      clientIp: safeClientIp(req),
      userAgent: posthogUserAgent(req.headers.get("user-agent")),
      // A missing value, or one outside the closed set, is replaced by the
      // platform the shell's user-agent marker shows.
      platform: isAppPlatform(platform) ? platform : appPlatformFromUserAgent(req.headers.get("user-agent")),
      entryDomain: safeEntryDomain(browserContext.entryDomain),
      referrer: safeReferrer(browserContext.referrer, req.url),
      screenWidth: safeDimension(browserContext.screenWidth),
      screenHeight: safeDimension(browserContext.screenHeight),
      viewportWidth: safeDimension(browserContext.viewportWidth),
      viewportHeight: safeDimension(browserContext.viewportHeight),
      ...(delivery ? { insertId: delivery.eventId } : {}),
    });

    if (delivery) {
      const providerDisabled = !isPosthogConfigured();
      if (!providerDisabled && !forwarded) return noContent("retry");
      if (!await analyticsReceiptStore().complete(delivery.eventId)) return noContent("retry");
      return noContent("delivered");
    }

    return noContent();
  } catch {
    return noContent();
  }
}
