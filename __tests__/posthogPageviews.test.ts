import { afterEach, describe, expect, it, vi } from "vitest";

const posthogState = vi.hoisted(() => ({
  captures: [] as Array<[string, Record<string, unknown>]>,
  captureTimestamps: [] as Array<number | null>,
  initConfig: null as Record<string, unknown> | null,
  initCount: 0,
  moduleLoads: 0,
  optedOut: true,
  holdStartup: false,
  resetCalls: [] as boolean[],
}));

vi.mock("@/lib/analyticsStartup", () => ({
  afterAnalyticsStartup: (callback: () => void) => {
    let cancelled = false;
    queueMicrotask(() => { if (!cancelled && !posthogState.holdStartup) callback(); });
    return () => { cancelled = true; };
  },
}));
vi.mock("posthog-js/dist/module.slim", () => ({
  get default() {
    posthogState.moduleLoads += 1;
    return {
      capture: (name: string, properties: Record<string, unknown>, options?: { timestamp?: Date }) => {
        if (!posthogState.optedOut) {
          posthogState.captures.push([name, properties]);
          posthogState.captureTimestamps.push(options?.timestamp?.getTime() ?? null);
        }
      },
      get_distinct_id: () => "$posthog_cookieless",
      init: (_token: string, config: Record<string, unknown>) => {
        posthogState.initCount += 1;
        posthogState.initConfig = config;
      },
      set_config: (config: Record<string, unknown>) => { posthogState.optedOut = config.capture_pageleave !== true; },
      reset: (resetDeviceId?: boolean) => { posthogState.resetCalls.push(resetDeviceId === true); },
    };
  },
}));

afterEach(() => {
  vi.resetModules();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  posthogState.captures = [];
  posthogState.captureTimestamps = [];
  posthogState.initConfig = null;
  posthogState.initCount = 0;
  posthogState.moduleLoads = 0;
  posthogState.optedOut = true;
  posthogState.holdStartup = false;
  posthogState.resetCalls = [];
  delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { navigator?: unknown }).navigator;
  delete (globalThis as { document?: unknown }).document;
});

describe("explicit PostHog pageviews", () => {
  it.each(["enabled", "off", "dnt"])("handles early pagehide without importing the SDK (%s)", async (mode) => {
    process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = "phc_test";
    posthogState.holdStartup = true;
    const values = new Map([["pubmaxx:analytics-consent:v1", "granted"]]);
    const win = Object.assign(new EventTarget(), {
      location: { pathname: "/map", search: "?utm_source=poster&gclid=click", origin: "https://pubmaxxing.com", host: "pubmaxxing.com" },
      localStorage: { getItem: (key: string) => values.get(key) ?? null },
    });
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", Object.assign(new EventTarget(), {
      visibilityState: "hidden",
      referrer: "https://www.google.co.uk/search?q=private-search#secret",
    }));
    const beacon = vi.fn<(url: string, body: Blob) => boolean>(() => true);
    vi.stubGlobal("navigator", { doNotTrack: "0", userAgent: "test browser", sendBeacon: beacon });
    const { syncPosthogConsent, capturePosthogPageview } = await import("@/lib/posthogClient");
    syncPosthogConsent(true);
    capturePosthogPageview("/map", "$posthog_cookieless");
    if (mode === "off") syncPosthogConsent(false);
    if (mode === "dnt") Object.defineProperty(navigator, "doNotTrack", { value: "1" });
    win.dispatchEvent(new Event("pagehide"));
    if (mode !== "enabled") {
      expect(beacon).not.toHaveBeenCalled();
      expect(posthogState.moduleLoads).toBe(0);
      return;
    }
    const body = JSON.parse(await (beacon.mock.calls[0]![1] as Blob).text());
    expect(body.batch[0].properties).toMatchObject({ distinct_id: "$posthog_cookieless", $cookieless_mode: true, $raw_user_agent: "test browser", $host: "pubmaxxing.com", $pathname: "/map", utm_source: "poster" });
    expect(JSON.stringify(body)).not.toContain("gclid");
    expect(body.batch[0].properties).toMatchObject({
      $referrer: "https://www.google.co.uk",
      $referring_domain: "www.google.co.uk",
    });
    expect(JSON.stringify(body)).not.toContain("private-search");
    expect(posthogState.moduleLoads).toBe(0);
    win.dispatchEvent(new Event("pagehide"));
    expect(beacon).toHaveBeenCalledOnce();
  });
});
