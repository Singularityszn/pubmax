import { afterEach, describe, expect, it, vi } from "vitest";

import {
  analyticsCollectionAllowed,
  analyticsConsentDecision,
  anonymousAnalyticsId,
  flushVerifiedAnalyticsOutbox,
  laneSourceFromSearch,
  setAnalyticsConsent,
  trackEvent,
  trackMeaningfulCoreAction,
} from "@/lib/analytics";
import {
  consentAwareBeforeSend,
  shouldMountVercelAnalytics,
} from "@/components/ConsentAwareVercelAnalytics";
import { consentAwareSpeedInsightsBeforeSend } from "@/components/ConsentAwareVercelSpeedInsights";
import { countVenueSignal } from "@/lib/venueCounts";
import { defined } from "@/__tests__/helpers/defined";

type FakeNavigator = Partial<Navigator> & {
  sendBeacon?: (url: string, data?: BodyInit | null) => boolean;
  doNotTrack?: string;
};

function setWindow(navigatorOverrides: FakeNavigator = {}, pathname = "/tonight"): Map<string, string> {
  const values = new Map<string, string>();
  const nav: FakeNavigator = {
    sendBeacon: vi.fn().mockReturnValue(true),
    ...navigatorOverrides,
  };
  // Node defines a getter-only navigator, so replace it rather than assign.
  Object.defineProperty(globalThis, "navigator", { value: nav, configurable: true, writable: true });
  (globalThis as { window?: unknown }).window = {
    location: { origin: "https://pubmaxxing.com", pathname },
    document: { referrer: "https://example.com/london-pubs?ask=free-text#results" },
    screen: { width: 1512, height: 982 },
    innerWidth: 1280,
    innerHeight: 820,
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      removeItem: (key: string) => values.delete(key),
      setItem: (key: string, value: string) => values.set(key, value),
    },
  };
  return values;
}

function makeStorageThrow(): void {
  const fail = () => { throw new Error("storage blocked"); };
  (globalThis as { window: { localStorage: unknown } }).window.localStorage = {
    getItem: fail,
    removeItem: fail,
    setItem: fail,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  if ((globalThis as { window?: unknown }).window) setAnalyticsConsent(false);
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { navigator?: unknown }).navigator;
});

describe("trackEvent", () => {
  it("no-ops when window is undefined (SSR / tests) and never throws", () => {
    expect(() => trackEvent("night_mode_active")).not.toThrow();
  });

  it("sends a known event via sendBeacon with allow-listed props", () => {
    setWindow();
    setAnalyticsConsent(true);
    trackEvent("booking_click", { venueId: "venue-1", tier: "direct" });
    const beacon = (globalThis as { navigator: FakeNavigator }).navigator
      .sendBeacon as ReturnType<typeof vi.fn>;
    expect(beacon).toHaveBeenCalledTimes(1);
    const [url, blob] = defined(beacon.mock.calls[0]);
    expect(url).toBe("/api/events");
    expect(blob).toBeInstanceOf(Blob);
  });

  it("keeps the guest's share token out of the product event request", async () => {
    const token = "abc123".repeat(5) + "ab";
    setWindow({}, `/invite/${token}`);
    setAnalyticsConsent(true);
    trackEvent("plan_shortlist_invite_opened");
    const beacon = (globalThis as { navigator: FakeNavigator }).navigator.sendBeacon as ReturnType<typeof vi.fn>;
    const blob = beacon.mock.calls[0]?.[1] as Blob;
    const payload = await blob.text();
    expect(JSON.parse(payload)).toMatchObject({ name: "plan_shortlist_invite_opened", path: null });
    expect(payload).not.toContain(token);
  });

  it("keeps the pub and list out of save events, including on a public pub page", async () => {
    setWindow({}, "/pubs/venue-1");
    setAnalyticsConsent(true);
    trackEvent("pub_save_requested", { venueId: "venue-1", listType: "Custom name" });
    const beacon = (globalThis as { navigator: FakeNavigator }).navigator.sendBeacon as ReturnType<typeof vi.fn>;
    const payload = await (beacon.mock.calls[0]![1] as Blob).text();
    expect(JSON.parse(payload)).toMatchObject({ name: "pub_save_requested", path: null, props: {} });
  });

  it("drops the station from a guide click before sending it", async () => {
    setWindow({}, "/stations/southwark");
    setAnalyticsConsent(true);
    trackEvent("guide_pub_clicked");
    const beacon = (globalThis as { navigator: FakeNavigator }).navigator.sendBeacon as ReturnType<typeof vi.fn>;
    const payload = await (beacon.mock.calls[0]?.[1] as Blob).text();
    expect(JSON.parse(payload)).toMatchObject({ name: "guide_pub_clicked", path: null, props: {} });
    expect(payload).not.toContain("southwark");
  });

  it("sends only a recognised street round action without the street, pub or referrer", async () => {
    setWindow({}, "/borough/islington");
    setAnalyticsConsent(true);
    trackEvent("street_round_interaction", { roundAction: "islington" });
    trackEvent("street_round_interaction", { roundAction: "directions", venueId: "venue-private", order: "Guinness" });
    const beacon = vi.mocked(navigator.sendBeacon);
    expect(beacon).toHaveBeenCalledTimes(1);
    const payload = await (beacon.mock.calls[0]?.[1] as Blob).text();
    expect(JSON.parse(payload)).toMatchObject({ name: "street_round_interaction", props: { roundAction: "directions" }, path: null });
    expect(payload).not.toMatch(/islington|venue-private|Guinness|example.com|referrer/);
  });

  it("sends a pub count alone, once a page load, and never while analytics are off", async () => {
    setWindow({}, "/pubs/venue-1");
    setAnalyticsConsent(false);
    countVenueSignal("venue-1", "opened");
    const beacon = vi.mocked(navigator.sendBeacon);
    expect(beacon).not.toHaveBeenCalled();
    setAnalyticsConsent(true);
    countVenueSignal("venue-1", "opened");
    countVenueSignal("venue-1", "opened");
    expect(beacon).toHaveBeenCalledTimes(1);
    expect(JSON.parse(await (beacon.mock.calls[0]?.[1] as Blob).text()))
      .toEqual({ venueCount: { venueId: "venue-1", signal: "opened" }, analyticsConsent: true });
  });

  it("adds bounded screen, viewport, and original referrer context to a known event", async () => {
    setWindow();
    Object.assign(window.location, { href: "https://pubmaxxing.com/map?utm_source=poster" });
    setAnalyticsConsent(true);

    trackEvent("booking_click", { venueId: "venue-1", tier: "direct" });

    const beacon = (globalThis as { navigator: FakeNavigator }).navigator
      .sendBeacon as ReturnType<typeof vi.fn>;
    const blob = beacon.mock.calls[0]?.[1] as Blob;
    const payload = JSON.parse(await blob.text()) as Record<string, unknown>;
    expect(payload).toMatchObject({
      name: "booking_click",
      context: {
        entryDomain: "pubmaxxing.com",
        screenWidth: 1512,
        screenHeight: 982,
        viewportWidth: 1280,
        viewportHeight: 820,
        referrer: "https://example.com",
      },
    });
  });

  it("retains a verified event after lost delivery and retries without a beacon", async () => {
    setWindow();
    setAnalyticsConsent(true);
    const fetchMock = vi.fn()
      .mockRejectedValueOnce(new Error("response lost"))
      .mockResolvedValueOnce(new Response(null, {
        status: 204,
        headers: { "x-analytics-delivery": "delivered" },
      }));
    vi.stubGlobal("fetch", fetchMock);

    trackEvent("plan_accepted", { stops: 3, grounded: true, anchored: true, routeReady: true, source: "near" }, { deliveryToken: "signed-delivery-token" });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await flushVerifiedAnalyticsOutbox();
    if (fetchMock.mock.calls.length === 1) await flushVerifiedAnalyticsOutbox();

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const beacon = (globalThis as { navigator: FakeNavigator }).navigator.sendBeacon as ReturnType<typeof vi.fn>;
    expect(beacon).not.toHaveBeenCalled();
  });

  it("cancels an active flush on revocation and cannot remove a re-granted event", async () => {
    setWindow();
    setAnalyticsConsent(true);
    await flushVerifiedAnalyticsOutbox();
    let resolveFirst!: (response: Response) => void;
    const firstResponse = new Promise<Response>((resolve) => { resolveFirst = resolve; });
    const fetchMock = vi.fn()
      .mockReturnValueOnce(firstResponse)
      .mockResolvedValue(new Response(null, {
        status: 204,
        headers: { "x-analytics-delivery": "delivered" },
      }));
    vi.stubGlobal("fetch", fetchMock);

    trackEvent("plan_accepted", { stops: 3, grounded: true, anchored: true, routeReady: true, source: "near" }, { deliveryToken: "revocation-token-a" });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    trackEvent("plan_completed", { ending: "get_home" }, { deliveryToken: "revocation-token-b" });

    setAnalyticsConsent(false);
    const firstSignal = (fetchMock.mock.calls[0]?.[1] as RequestInit | undefined)?.signal as AbortSignal | undefined;
    expect(firstSignal?.aborted).toBe(true);

    setAnalyticsConsent(true);
    trackEvent("plan_accepted", { stops: 3, grounded: true, anchored: true, routeReady: true, source: "near" }, { deliveryToken: "revocation-token-a" });
    resolveFirst(new Response(null, {
      status: 204,
      headers: { "x-analytics-delivery": "delivered" },
    }));
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await flushVerifiedAnalyticsOutbox();

    const deliveredTokens = fetchMock.mock.calls.flatMap((call) => {
      const body = (call[1] as RequestInit).body;
      return typeof body === "string"
        ? [JSON.parse(body).deliveryToken]
        : [];
    });
    expect(deliveredTokens).toEqual(["revocation-token-a", "revocation-token-a"]);
    expect(deliveredTokens).not.toContain("revocation-token-b");
  });

  it("creates no persistent id before consent and clears it after revocation", () => {
    setWindow();
    const fetchMock = vi.fn().mockResolvedValue(new Response(null));
    vi.stubGlobal("fetch", fetchMock);
    expect(anonymousAnalyticsId()).toBe("$posthog_cookieless");

    setAnalyticsConsent(true);
    const first = anonymousAnalyticsId();
    const second = anonymousAnalyticsId();

    expect(first).toBe("$posthog_cookieless");
    expect(second).toBe(first);
    expect(first).not.toContain("@");

    setAnalyticsConsent(false);
    expect(anonymousAnalyticsId()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalledWith(
      "/api/referrals/claim-attribution",
      expect.anything(),
    );
  });

  it("persists both consent answers so declining does not become a first visit again", () => {
    const storage = setWindow();
    expect(analyticsConsentDecision()).toBeNull();

    setAnalyticsConsent(true);
    expect(analyticsConsentDecision()).toBe("granted");

    setAnalyticsConsent(false);
    expect(analyticsConsentDecision()).toBe("denied");
    expect(storage.get("pubmaxx:analytics-consent:v1")).toBe("denied");
  });

  it("fails closed when storage is blocked unless consent was explicitly granted in memory", () => {
    setWindow();
    makeStorageThrow();
    expect(anonymousAnalyticsId()).toBeNull();

    setAnalyticsConsent(true);
    expect(anonymousAnalyticsId()).toBe("$posthog_cookieless");
    expect(analyticsConsentDecision()).toBe("granted");

    setAnalyticsConsent(false);
    expect(anonymousAnalyticsId()).toBeNull();
    expect(analyticsConsentDecision()).toBe("denied");
    expect(analyticsCollectionAllowed()).toBe(false);
  });

  it("stays undecided when a fresh session cannot read storage", async () => {
    vi.resetModules();
    setWindow();
    makeStorageThrow();
    const freshAnalytics = await import("@/lib/analytics");

    expect(freshAnalytics.analyticsConsentDecision()).toBeNull();
    expect(freshAnalytics.analyticsCollectionAllowed()).toBe(true);
  });

  it("never infers a consent decision from a missing storage record", () => {
    const storage = setWindow();
    setAnalyticsConsent(false);
    storage.delete("pubmaxx:analytics-consent:v1");

    expect(analyticsConsentDecision()).toBeNull();
    expect(analyticsCollectionAllowed()).toBe(true);
  });

  it("forwards with empty props when none are given", () => {
    setWindow();
    setAnalyticsConsent(true);
    trackEvent("tour_complete");
    const beacon = (globalThis as { navigator: FakeNavigator }).navigator
      .sendBeacon as ReturnType<typeof vi.fn>;
    expect(beacon).toHaveBeenCalledTimes(1);
  });

  it("drops an unknown event silently (never throws)", () => {
    setWindow();
    expect(() =>
      // @ts-expect-error intentionally invalid event name for this test
      trackEvent("not_a_real_event", { count: 3 }),
    ).not.toThrow();
    const beacon = (globalThis as { navigator: FakeNavigator }).navigator
      .sendBeacon as ReturnType<typeof vi.fn>;
    expect(beacon).not.toHaveBeenCalled();
  });

  it("honors Do-Not-Track and never calls sendBeacon", () => {
    setWindow({ doNotTrack: "1" });
    setAnalyticsConsent(true);
    trackEvent("plan_created", { count: 3 });
    const beacon = (globalThis as { navigator: FakeNavigator }).navigator
      .sendBeacon as ReturnType<typeof vi.fn>;
    expect(beacon).not.toHaveBeenCalled();
  });

  it("sends nothing from an automated browser, which posthog-js also drops", () => {
    setWindow({ webdriver: true });
    setAnalyticsConsent(true);
    trackEvent("plan_created", { count: 3 });
    const beacon = (globalThis as { navigator: FakeNavigator }).navigator
      .sendBeacon as ReturnType<typeof vi.fn>;
    expect(beacon).not.toHaveBeenCalled();
  });

  it("swallows errors thrown by sendBeacon (analytics must never break the app)", () => {
    setWindow({
      sendBeacon: vi.fn().mockImplementation(() => {
        throw new Error("blocked by adblocker");
      }),
    });
    setAnalyticsConsent(true);
    expect(() => trackEvent("tour_complete", { completed: true })).not.toThrow();
  });

  it("fires lane_to_plan event with source + stops props via sendBeacon", () => {
    setWindow();
    setAnalyticsConsent(true);
    trackEvent("lane_to_plan", { source: "tonight-lane", stops: 3 });
    const beacon = (globalThis as { navigator: FakeNavigator }).navigator
      .sendBeacon as ReturnType<typeof vi.fn>;
    expect(beacon).toHaveBeenCalledTimes(1);
    const [url, blob] = defined(beacon.mock.calls[0]);
    expect(url).toBe("/api/events");
    expect(blob).toBeInstanceOf(Blob);
  });

  it("sends nothing to any analytics destination after opting out", () => {
    setWindow();
    setAnalyticsConsent(false);
    expect(analyticsCollectionAllowed()).toBe(false);
    trackEvent("tonight_screen_view");
    const beacon = (globalThis as { navigator: FakeNavigator }).navigator
      .sendBeacon as ReturnType<typeof vi.fn>;
    expect(beacon).not.toHaveBeenCalled();
    expect(consentAwareBeforeSend({ type: "pageview", url: "/tonight" })).toBeNull();
  });

  it("sends the reviewed Weekly Meaningful Pubmaxxers roll-up through the same preference", () => {
    setWindow();
    setAnalyticsConsent(false);
    trackMeaningfulCoreAction("plan_completed");
    const beacon = (globalThis as { navigator: FakeNavigator }).navigator
      .sendBeacon as ReturnType<typeof vi.fn>;
    expect(beacon).not.toHaveBeenCalled();

    setAnalyticsConsent(true);
    trackMeaningfulCoreAction("memory_reviewed");
    expect(beacon).toHaveBeenCalledTimes(1);
    expect(beacon.mock.calls[0]?.[0]).toBe("/api/events");
  });

  it("allows Vercel pageviews only after consent and still honors DNT", () => {
    setWindow();
    setAnalyticsConsent(true);
    Object.assign(window.location, { href: "https://pubmaxxing.com/tonight" });
    Object.assign(window.document, { referrer: "" });
    const event = { type: "pageview" as const, url: "/tonight" };
    expect(analyticsCollectionAllowed()).toBe(true);
    expect(consentAwareBeforeSend(event)).toEqual(event);

    (globalThis as { navigator: FakeNavigator }).navigator.doNotTrack = "1";
    expect(analyticsCollectionAllowed()).toBe(false);
    expect(consentAwareBeforeSend(event)).toBeNull();
  });

  it.each(["/auth/reset-password#token_hash=secret", "https://pubmaxxing.com/auth/reset-password#token_hash=secret"])("excludes recovery URLs from both Vercel analytics sinks after consent: %s", url => {
    setWindow();
    setAnalyticsConsent(true);
    expect(consentAwareBeforeSend({ type: "pageview", url })).toBeNull();
    expect(consentAwareSpeedInsightsBeforeSend({ type: "vital", url, route: "/auth/reset-password" })).toBeNull();
  });

  it("does not load Vercel's remote debug script during local development", () => {
    expect(shouldMountVercelAnalytics("development")).toBe(false);
    expect(shouldMountVercelAnalytics("test")).toBe(false);
    expect(shouldMountVercelAnalytics("production")).toBe(false);
    expect(shouldMountVercelAnalytics("production", "1")).toBe(true);
  });

  it("allows Vercel Speed Insights vitals only after consent and still honors DNT", () => {
    setWindow();
    setAnalyticsConsent(true);
    Object.assign(window.location, { href: "https://pubmaxxing.com/map" });
    Object.assign(window.document, { referrer: "" });
    const event = { type: "vital" as const, url: "https://pubmaxxing.com/map", route: "/map" };
    expect(analyticsCollectionAllowed()).toBe(true);
    expect(consentAwareSpeedInsightsBeforeSend(event)).toEqual(event);

    (globalThis as { navigator: FakeNavigator }).navigator.doNotTrack = "1";
    expect(analyticsCollectionAllowed()).toBe(false);
    expect(consentAwareSpeedInsightsBeforeSend(event)).toBeNull();
  });
});

describe("Vercel telemetry privacy", () => {
  function publicPage() {
    setWindow();
    Object.assign(window.location, { href: "https://pubmaxxing.com/map", pathname: "/map" });
    Object.assign(window.document, { referrer: "" });
    setAnalyticsConsent(true);
  }

  it.each(["/map?lat=51.5", "/map#secret", "/profile", "https://other.example/map"])(
    "drops private event URL %s", (url) => {
      publicPage();
      expect(consentAwareBeforeSend({ type: "pageview", url })).toBeNull();
      expect(consentAwareSpeedInsightsBeforeSend({ type: "vital", url })).toBeNull();
    },
  );

  it("drops events when the current location, referrer or vital route is private", () => {
    publicPage();
    expect(consentAwareSpeedInsightsBeforeSend({ type: "vital", url: "/map", route: "/profile" })).toBeNull();
    Object.assign(window.document, { referrer: "https://pubmaxxing.com/plan/secret" });
    expect(consentAwareBeforeSend({ type: "pageview", url: "/map" })).toBeNull();
    Object.assign(window.document, { referrer: "" });
    Object.assign(window.location, { href: "https://pubmaxxing.com/map?token=secret" });
    expect(consentAwareBeforeSend({ type: "pageview", url: "/map" })).toBeNull();
  });

  it("keeps only the reviewed fields of public events", () => {
    publicPage();
    const pageview = { type: "pageview" as const, url: "/map", referrer: "/profile" };
    const vital = { type: "vital" as const, url: "/map", route: "/map", referrer: "/profile" };
    expect(consentAwareBeforeSend(pageview)).toEqual({ type: "pageview", url: "/map" });
    expect(consentAwareSpeedInsightsBeforeSend(vital)).toEqual({ type: "vital", url: "/map", route: "/map" });
  });
});

describe("laneSourceFromSearch", () => {
  it("returns the canonical token for exact allowlisted src values", () => {
    expect(laneSourceFromSearch("?src=tonight-lane")).toBe("tonight-lane");
    expect(laneSourceFromSearch("?src=tonight-vibes")).toBe("tonight-vibes");
    expect(laneSourceFromSearch("?occasion=coffee&src=landing-why")).toBe("landing-why");
    expect(laneSourceFromSearch("?src=whats-on-quiz&x=1")).toBe("whats-on-quiz");
    expect(laneSourceFromSearch("?src=whats-on-sport")).toBe("whats-on-sport");
    expect(laneSourceFromSearch("?src=whats-on-deal")).toBe("whats-on-deal");
    expect(laneSourceFromSearch("?src=whats-on-music")).toBe("whats-on-music");
  });

  it("returns null without a src param (default /plan visits stay silent)", () => {
    expect(laneSourceFromSearch("")).toBeNull();
    expect(laneSourceFromSearch("?other=1")).toBeNull();
  });

  it("returns null for unknown or empty src values", () => {
    expect(laneSourceFromSearch("?src=")).toBeNull();
    expect(laneSourceFromSearch("?src=nav")).toBeNull();
    expect(laneSourceFromSearch("?src=discover-editorial")).toBeNull();
  });

  it("rejects prefix-extended src values — raw query text never reaches telemetry", () => {
    expect(laneSourceFromSearch("?src=whats-on-jane.doe@example.com")).toBeNull();
    expect(laneSourceFromSearch("?src=tonight-lane-extra")).toBeNull();
    expect(laneSourceFromSearch("?src=whats-on")).toBeNull();
  });
});
