// @vitest-environment jsdom
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

/**
 * Drives the real posthog-js with the shipped browser config and a stubbed
 * fetch, so the proof is what leaves the browser, not what the config says.
 * The config-literal test in posthogClient.test.ts passed while /flags sent
 * the account id and the raw landing URL, and while replay, heatmaps and
 * identify were dropped by before_send (week security review M3, M4, T9).
 *
 * posthog-js is a process singleton that vi.resetModules does not reload, so
 * the file boots it ONCE and each case reads the same session.
 */

const TOKEN = "phc_boundary_test";
const ANON = "$posthog_cookieless";
const ACCOUNT_ID = "018f47a2-8e71-7a7a-9f18-8b953d45b2da";
const LANDING = "/map?utm_source=poster&utm_medium=qr&utm_campaign=winter&utm_content=beer-mat&utm_term=cheap-pints&gclid=unique-click&utm_id=unique-click&authAttempt=abc123#access_token=SECRETTOKEN";
// What the ingest host would answer if a project switched every feature on.
// The browser config alone must keep them off.
const PERMISSIVE_REMOTE_CONFIG = {
  status: 1,
  featureFlags: {},
  flags: {},
  sessionRecording: { endpoint: "/s/" },
  heatmaps: true,
  surveys: true,
  autocaptureExceptions: true,
  autocapture_opt_out: false,
};

type SentRequest = { url: string; body: string };

const sent: SentRequest[] = [];

async function bodyText(body: unknown): Promise<string> {
  if (typeof body === "string") return body;
  if (body instanceof Blob) return body.text();
  if (body instanceof URLSearchParams) return body.toString();
  return body == null ? "" : String(body);
}

function decodedRequests(): string[] {
  return sent.map(({ url, body }) => {
    let decoded = body;
    try {
      decoded = decodeURIComponent(body);
    } catch {
      // Keep the raw body when it is not URI encoded.
    }
    // The SDK sends base64 as form data or as a plain beacon body.
    const data = url.includes("compression=base64") ? new URLSearchParams(body).get("data") ?? body : null;
    if (data) decoded = Buffer.from(data, "base64").toString("utf8");
    return `${url} ${decoded}`;
  });
}

function emittedEvents() {
  return decodedRequests().flatMap((request) => {
    const body = request.slice(request.indexOf(" ") + 1);
    if (!body) return [];
    type EmittedEvent = { event: string; properties: Record<string, unknown> };
    const parsed = JSON.parse(body) as EmittedEvent | EmittedEvent[] | { batch: EmittedEvent[] };
    return Array.isArray(parsed) ? parsed : "batch" in parsed ? parsed.batch : [parsed];
  });
}

function settle(ms = 300): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let posthog: (typeof import("posthog-js/dist/module.slim"))["default"];

beforeAll(async () => {
  vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", TOKEN);
  vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    sent.push({ url: input.toString(), body: await bodyText(init?.body) });
    return new Response(JSON.stringify(PERMISSIVE_REMOTE_CONFIG), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }));
  Object.defineProperty(window.navigator, "sendBeacon", {
    configurable: true,
    value: (url: string, body?: BodyInit | null) => {
      void bodyText(body).then((text) => sent.push({ url, body: text }));
      return true;
    },
  });

  // The SDK reads remote config from the config.js script, which jsdom never
  // runs. Seed the global that script fills, so the server says "all on".
  // Supply the browser observer that the CDN would load. The real SDK must
  // register it and remove private attribution before sending the metric.
  const onLCP = vi.fn<(report: (metric: unknown) => void) => void>();
  vi.stubGlobal("__PosthogExtensions__", {
    postHogWebVitalsCallbacksByFlavor: {
      "web-vitals-with-attribution": { onLCP, onCLS: vi.fn(), onFCP: vi.fn(), onINP: vi.fn() },
    },
  });
  Object.assign(window, {
    _POSTHOG_REMOTE_CONFIG: { [TOKEN]: { config: PERMISSIVE_REMOTE_CONFIG, siteApps: [] } },
  });
  window.history.replaceState(null, "", LANDING);
  Object.defineProperty(window.performance, "getEntriesByType", {
    configurable: true,
    value: (type: string) => type === "navigation"
      ? [{ name: "https://pubmaxxing.com" + LANDING.replace("?", "?pm_entry=uk&") }]
      : [],
  });
  window.localStorage.setItem("pubmaxx:analytics-consent:v1", "granted");
  window.localStorage.setItem("pubmaxx:analytics-id:v1", ANON);
  window.localStorage.setItem("pubmaxx:pint-index-seen:v1", "seen");
  // The release before this fix called identify(<account id>) after sign-in,
  // and posthog-js persisted that person in its cookie and localStorage.
  const identified = JSON.stringify({
    distinct_id: ACCOUNT_ID,
    $device_id: ANON,
    $user_state: "identified",
  });
  window.localStorage.setItem(`ph_${TOKEN}_posthog`, identified);
  document.cookie = `ph_${TOKEN}_posthog=${encodeURIComponent(identified)}; path=/`;

  const { posthogBrowserConfig, syncPosthogConsent } = await import("@/lib/posthogClient");
  // jsdom's user agent trips the SDK bot filter; production keeps that filter.
  Object.assign(posthogBrowserConfig, {
    opt_out_useragent_filter: true,
    disable_compression: true,
  });
  syncPosthogConsent(true);
  window.dispatchEvent(new Event("pubmax:pin-reveal"));
  posthog = (await import("posthog-js/dist/module.slim")).default;
  await vi.waitFor(() => expect(posthog.__loaded).toBe(true));

  const { capturePosthogPageview } = await import("@/lib/posthogClient");
  capturePosthogPageview("/map", ANON);
  onLCP.mock.calls.at(-1)?.[0]({
    name: "LCP", value: 1234, rating: "good", attribution: { element: "private-hero-text" },
  });
  document.body.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 5, clientY: 5 }));
  const stepPanel = document.createElement("section");
  stepPanel.className = "outingSteps";
  stepPanel.setAttribute("aria-label", "Steps tonight");
  stepPanel.innerHTML = '<h3>Steps tonight</h3><p class="outingSteps__count">At least 4,321 steps</p><button type="button">Stop counting</button>';
  document.body.append(stepPanel);
  for (const target of [stepPanel.querySelector("p"), stepPanel.querySelector("p"), stepPanel.querySelector("p"), stepPanel.querySelector("button")]) {
    target?.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 9, clientY: 9 }));
  }
  // The lazy flag, recorder, heatmap and survey loads that fire after init
  // when enabled all land inside this window. Capture is batched, so the
  // pageview is still queued here.
  await settle(500);
  window.history.replaceState(null, "", "/privacy");
  capturePosthogPageview("/privacy", ANON);
  await settle(10);
  // Internal navigation carries the previous visit on the next pageview.
  // Leaving the document flushes the final pageleave in the same beacon.
  window.dispatchEvent(new Event("pagehide"));
  window.dispatchEvent(new Event("beforeunload"));
  await settle(100);
});

afterAll(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("PostHog SDK boundary (real posthog-js, stubbed fetch)", () => {
  it("sends Web Vitals without private attribution, account IDs or sign-in links", () => {
    expect(sent.length).toBeGreaterThan(0);
    const vitals = emittedEvents().find(({ event }) => event === "$web_vitals");
    expect(vitals?.properties.$web_vitals_LCP_value).toBe(1234);
    for (const request of decodedRequests()) {
      expect(request).not.toContain("private-hero-text");
      expect(request).not.toContain(ACCOUNT_ID);
      expect(request).not.toContain("SECRETTOKEN");
      expect(request).not.toContain("authAttempt");
    }
  });
});

describe("consent epochs at the real SDK boundary", () => {
  it.each(["queued", "direct"])("isolates the first %s view and its exit after renewed consent", async (mode) => {
    const { capturePosthogPageview, syncPosthogConsent } = await import("@/lib/posthogClient");
    const events = emittedEvents;
    const firstId = mode === "queued" ? "$posthog_cookieless" : "$posthog_cookieless";
    const renewedId = mode === "queued" ? "$posthog_cookieless" : "$posthog_cookieless";
    const start = Date.now();
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(start);
      posthog.set_config({ request_batching: false });
      syncPosthogConsent(false);
      sent.length = 0;
      window.localStorage.setItem("pubmaxx:analytics-id:v1", firstId);
      window.history.replaceState(null, "", "/privacy");
      syncPosthogConsent(true);
      capturePosthogPageview("/privacy", firstId);
      await vi.waitFor(() => expect(events()).toEqual(expect.arrayContaining([
        expect.objectContaining({ properties: expect.objectContaining({ distinct_id: firstId }) }),
      ])));
      const oldView = events().find(({ event, properties }) => event === "$pageview" && properties.distinct_id === firstId)!;

      syncPosthogConsent(false);
      window.localStorage.removeItem("pubmaxx:analytics-id:v1");
      sent.length = 0;
      vi.setSystemTime(start + 120_000);
      capturePosthogPageview("/privacy", firstId);
      posthog.capture("$pageview", { $pathname: "/privacy", $pubmaxx_anonymous_id: firstId });
      window.dispatchEvent(new Event("scroll"));
      window.dispatchEvent(new Event("pagehide"));
      await settle(10);
      expect(sent).toHaveLength(0);
      expect(Object.keys(window.localStorage).filter((key) => key.startsWith("ph_"))).toEqual([]);
      expect(document.cookie).not.toMatch(/ph_/);

      window.localStorage.setItem("pubmaxx:analytics-id:v1", renewedId);
      syncPosthogConsent(true);
      if (mode === "direct") await settle(10);
      capturePosthogPageview("/privacy", renewedId);
      await vi.waitFor(() => expect(events().some(({ properties }) => properties.distinct_id === renewedId)).toBe(true));
      const renewedView = events().find(({ event, properties }) => event === "$pageview" && properties.distinct_id === renewedId)!;
      expect(renewedView.properties.$pageview_id).toEqual(expect.any(String));
      expect(renewedView.properties.$pageview_id).not.toBe(oldView.properties.$pageview_id);

      vi.setSystemTime(start + 123_000);
      window.dispatchEvent(new Event("pagehide"));
      await settle(10);
      const exit = events().find(({ event, properties }) => event === "$pageleave" && properties.distinct_id === renewedId)!;
      expect(exit.properties).toMatchObject({
        $prev_pageview_id: renewedView.properties.$pageview_id,
        $prev_pageview_duration: expect.any(Number),
        $prev_pageview_max_content_percentage: expect.any(Number),
      });
      expect(exit.properties.$prev_pageview_duration).toBeGreaterThan(2);
      expect(exit.properties.$prev_pageview_duration).toBeLessThanOrEqual(3);
      expect(exit.properties.$prev_pageview_id).not.toBe(oldView.properties.$pageview_id);

      window.history.replaceState(null, "", "/terms");
      capturePosthogPageview("/terms", renewedId);
      await settle(10);
      const nextView = events().find(({ event, properties }) => event === "$pageview" && properties.distinct_id === renewedId && properties.$pathname === "/terms")!;
      expect(nextView.properties).toMatchObject({
        $prev_pageview_id: renewedView.properties.$pageview_id,
        $prev_pageview_duration: exit.properties.$prev_pageview_duration,
      });
      expect(renewedView.properties).not.toHaveProperty("$prev_pageview_id");
      expect(Object.keys(renewedView.properties).filter((key) => key.startsWith("$prev_pageview_"))).toEqual([]);
    } finally {
      syncPosthogConsent(false);
      vi.useRealTimers();
    }
  });
});
