import { afterEach, describe, expect, it, vi } from "vitest";

import {
  analyticsCollectionAllowed,
  anonymousAnalyticsId,
  laneSourceFromSearch,
  setAnalyticsConsent,
  trackEvent,
} from "@/lib/analytics";
import {
  consentAwareBeforeSend,
} from "@/components/ConsentAwareVercelAnalytics";
import { consentAwareSpeedInsightsBeforeSend } from "@/components/ConsentAwareVercelSpeedInsights";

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

afterEach(() => {
  vi.restoreAllMocks();
  if ((globalThis as { window?: unknown }).window) setAnalyticsConsent(false);
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { navigator?: unknown }).navigator;
});

describe("trackEvent", () => {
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

  it("keeps the previous Plan id out of the repeat night creation event", async () => {
    const id = "45130541-3c65-4823-a4fb-71cf403c3d6d";
    setWindow({}, `/plan/${id}`);
    setAnalyticsConsent(true);
    trackEvent("plan_created", { count: 3 });
    const beacon = vi.mocked(navigator.sendBeacon);
    const payload = await (beacon.mock.calls[0]?.[1] as Blob).text();
    expect(JSON.parse(payload)).toMatchObject({ name: "plan_created", path: "/plan/[id]" });
    expect(payload).not.toContain(id);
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

  it("honors Do-Not-Track and never calls sendBeacon", () => {
    setWindow({ doNotTrack: "1" });
    setAnalyticsConsent(true);
    trackEvent("plan_created", { count: 3 });
    const beacon = (globalThis as { navigator: FakeNavigator }).navigator
      .sendBeacon as ReturnType<typeof vi.fn>;
    expect(beacon).not.toHaveBeenCalled();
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

  it.each(["/auth/reset-password#token_hash=secret", "https://pubmaxxing.com/auth/reset-password#token_hash=secret", "/auth/email-link"])("excludes one-use link URLs from both Vercel analytics sinks after consent: %s", url => {
    setWindow();
    setAnalyticsConsent(true);
    expect(consentAwareBeforeSend({ type: "pageview", url })).toBeNull();
    expect(consentAwareSpeedInsightsBeforeSend({ type: "vital", url, route: "/auth/reset-password" })).toBeNull();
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
});

describe("laneSourceFromSearch", () => {
  it("rejects prefix-extended src values — raw query text never reaches telemetry", () => {
    expect(laneSourceFromSearch("?src=whats-on-jane.doe@example.com")).toBeNull();
    expect(laneSourceFromSearch("?src=tonight-lane-extra")).toBeNull();
    expect(laneSourceFromSearch("?src=whats-on")).toBeNull();
  });
});
