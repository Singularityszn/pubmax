import { afterEach, describe, expect, it, vi } from "vitest";

const posthogState = vi.hoisted(() => ({
  captures: [] as Array<[string, Record<string, unknown>]>,
  initConfig: null as Record<string, unknown> | null,
  initCount: 0,
  moduleLoads: 0,
  optedOut: true,
  missingMember: null as string | null,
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
vi.mock("posthog-js", () => ({
  get default() {
    posthogState.moduleLoads += 1;
    return {
      _send_request: posthogState.missingMember === "_send_request" ? undefined : vi.fn(),
      kd: posthogState.missingMember === "kd" ? undefined : { unload: vi.fn() },
      xd: posthogState.missingMember === "xd" ? undefined : { retriableRequest: vi.fn() },
      capture: (name: string, properties: Record<string, unknown>) => {
        if (!posthogState.optedOut) posthogState.captures.push([name, properties]);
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
  posthogState.initConfig = null;
  posthogState.initCount = 0;
  posthogState.moduleLoads = 0;
  posthogState.optedOut = true;
  posthogState.missingMember = null;
  posthogState.holdStartup = false;
  posthogState.resetCalls = [];
  delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { navigator?: unknown }).navigator;
  delete (globalThis as { document?: unknown }).document;
});

describe("explicit PostHog pageviews", () => {
  it.each(["_send_request", "kd", "xd"])("fails closed when the SDK lacks %s", async (member) => {
    process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = "phc_test";
    posthogState.missingMember = member;
    const { syncPosthogConsent, capturePosthogPageview } = await import("@/lib/posthogClient");
    syncPosthogConsent(true);
    capturePosthogPageview("/map", "$posthog_cookieless");
    await vi.waitFor(() => expect(posthogState.moduleLoads).toBeGreaterThan(0));
    expect(posthogState.captures).toEqual([]);
  });

  it.each(["enabled", "off", "dnt"])("handles early pagehide without importing the SDK (%s)", async (mode) => {
    process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = "phc_test";
    posthogState.holdStartup = true;
    const values = new Map([["pubmaxx:analytics-consent:v1", "granted"]]);
    const win = Object.assign(new EventTarget(), {
      location: { pathname: "/map", search: "?utm_source=poster&gclid=click", origin: "https://pubmaxxing.com", host: "pubmaxxing.com" },
      localStorage: { getItem: (key: string) => values.get(key) ?? null },
    });
    vi.stubGlobal("window", win);
    vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "hidden", referrer: "" }));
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
    expect(posthogState.moduleLoads).toBe(0);
    win.dispatchEvent(new Event("pagehide"));
    expect(beacon).toHaveBeenCalledOnce();
  });

  it("boots a returning consented session with its persisted device identity", async () => {
    process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = "phc_test";
    const anonymousId = "$posthog_cookieless";
    const values = new Map([
      ["pubmaxx:analytics-consent:v1", "granted"],
      ["pubmaxx:analytics-id:v1", anonymousId],
    ]);
    vi.stubGlobal("navigator", { doNotTrack: "0" });
    vi.stubGlobal("window", {
      addEventListener: () => undefined,
      location: { pathname: "/map" },
      localStorage: {
        getItem: (key: string) => values.get(key) ?? null,
      },
    });

    await import("@/instrumentation-client");
    const { anonymousAnalyticsId } = await import("@/lib/analytics");
    const { capturePosthogPageview } = await import("@/lib/posthogClient");
    const returningId = anonymousAnalyticsId();
    capturePosthogPageview("/map", returningId);

    await vi.waitFor(() => {
      expect(posthogState.captures).toEqual([
        ["$pageview", {
          $pathname: "/map",
          $pubmaxx_anonymous_id: anonymousId,
          $pubmaxx_skip_previous_engagement: true,
        }],
      ]);
    });
    expect(posthogState.initCount).toBe(1);
    const getDeviceId = posthogState.initConfig?.get_device_id as
      | ((generatedId: string) => string)
      | undefined;
    expect(getDeviceId).toBeUndefined();
  });

  it("preserves post-consent route order while the SDK initializes", async () => {
    process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = "phc_test";
    const {
      capturePosthogPageview,
      syncPosthogConsent,
    } = await import("@/lib/posthogClient");
    const anonymousId = "$posthog_cookieless";

    syncPosthogConsent(true);
    capturePosthogPageview("/tonight", anonymousId);
    capturePosthogPageview("/map", anonymousId);
    capturePosthogPageview("/privacy", anonymousId);
    expect(posthogState.captures).toEqual([]);

    await vi.waitFor(() => {
      expect(posthogState.captures).toEqual([
        ["$pageview", {
          $pathname: "/tonight",
          $pubmaxx_anonymous_id: anonymousId,
          $pubmaxx_skip_previous_engagement: true,
        }],
        ["$pageview", {
          $pathname: "/map",
          $pubmaxx_anonymous_id: anonymousId,
          $pubmaxx_skip_previous_engagement: true,
        }],
        ["$pageview", {
          $pathname: "/privacy",
          $pubmaxx_anonymous_id: anonymousId,
          $pubmaxx_skip_previous_engagement: true,
        }],
      ]);
    });

    capturePosthogPageview("/privacy", anonymousId);
    capturePosthogPageview("/terms", anonymousId);

    expect(posthogState.captures).toEqual([
      ["$pageview", {
        $pathname: "/tonight",
        $pubmaxx_anonymous_id: anonymousId,
        $pubmaxx_skip_previous_engagement: true,
      }],
      ["$pageview", {
        $pathname: "/map",
        $pubmaxx_anonymous_id: anonymousId,
        $pubmaxx_skip_previous_engagement: true,
      }],
      ["$pageview", {
        $pathname: "/privacy",
        $pubmaxx_anonymous_id: anonymousId,
        $pubmaxx_skip_previous_engagement: true,
      }],
      ["$pageview", {
        $pathname: "/terms",
        $pubmaxx_anonymous_id: anonymousId,
      }],
    ]);
  });

  it("discards pre-consent pageviews and starts with the current path at acceptance", async () => {
    process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = "phc_test";
    const {
      capturePosthogPageview,
      syncPosthogConsent,
    } = await import("@/lib/posthogClient");
    const anonymousId = "$posthog_cookieless";

    capturePosthogPageview("/map", anonymousId);
    syncPosthogConsent(true);
    capturePosthogPageview("/tonight", anonymousId);

    await vi.waitFor(() => {
      expect(posthogState.captures).toEqual([
        ["$pageview", {
          $pathname: "/tonight",
          $pubmaxx_anonymous_id: anonymousId,
          $pubmaxx_skip_previous_engagement: true,
        }],
      ]);
    });
  });

  it("discards a queued pageview when consent is declined", async () => {
    process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = "phc_test";
    const {
      capturePosthogPageview,
      syncPosthogConsent,
    } = await import("@/lib/posthogClient");

    syncPosthogConsent(true);
    capturePosthogPageview("/map", "$posthog_cookieless");
    syncPosthogConsent(false);
    syncPosthogConsent(true);

    await vi.waitFor(() => expect(posthogState.initCount).toBe(1));
    expect(posthogState.captures).toEqual([]);
  });

  it("waits for the SDK to opt back in before capturing after re-consent", async () => {
    process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = "phc_test";
    const {
      capturePosthogPageview,
      syncPosthogConsent,
    } = await import("@/lib/posthogClient");
    const anonymousId = "$posthog_cookieless";

    syncPosthogConsent(true);
    capturePosthogPageview("/tonight", anonymousId);
    await vi.waitFor(() => expect(posthogState.captures).toHaveLength(1));

    syncPosthogConsent(false);
    syncPosthogConsent(true);
    capturePosthogPageview("/map", anonymousId);

    await vi.waitFor(() => {
      expect(posthogState.captures.at(-1)).toEqual([
        "$pageview",
        {
          $pathname: "/map",
          $pubmaxx_anonymous_id: anonymousId,
          $pubmaxx_skip_previous_engagement: true,
        },
      ]);
    });
    expect(posthogState.resetCalls).toEqual([true, true]);
  });

  it("does not count query-only navigation and never sends query data", async () => {
    process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = "phc_test";
    const {
      capturePosthogPageview,
      syncPosthogConsent,
    } = await import("@/lib/posthogClient");
    const anonymousId = "$posthog_cookieless";

    syncPosthogConsent(true);
    capturePosthogPageview("/map", anonymousId);
    await vi.waitFor(() => expect(posthogState.captures).toHaveLength(1));

    capturePosthogPageview("/map?sel=venue-secret", anonymousId);
    capturePosthogPageview("/map", anonymousId);

    expect(posthogState.captures).toEqual([
      ["$pageview", {
        $pathname: "/map",
        $pubmaxx_anonymous_id: anonymousId,
        $pubmaxx_skip_previous_engagement: true,
      }],
    ]);
  });

  it("excludes moderation routes from product pageviews", async () => {
    process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = "phc_test";
    const {
      capturePosthogPageview,
      syncPosthogConsent,
    } = await import("@/lib/posthogClient");
    const anonymousId = "$posthog_cookieless";

    syncPosthogConsent(true);
    capturePosthogPageview("/admin", anonymousId);
    capturePosthogPageview("/admin/community-prices", anonymousId);

    await vi.waitFor(() => expect(posthogState.initCount).toBe(1));
    expect(posthogState.captures).toEqual([]);
  });

  it.each(["/admin", "/unknown/private-value"])(
    "captures a return to the same product route after excluded route %s",
    async (excludedPath) => {
      process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = "phc_test";
      const {
        capturePosthogPageview,
        syncPosthogConsent,
      } = await import("@/lib/posthogClient");
      const anonymousId = "$posthog_cookieless";

      syncPosthogConsent(true);
      capturePosthogPageview("/map", anonymousId);
      await vi.waitFor(() => expect(posthogState.captures).toHaveLength(1));

      capturePosthogPageview(excludedPath, anonymousId);
      capturePosthogPageview("/map", anonymousId);

      expect(posthogState.captures).toEqual([
        ["$pageview", {
          $pathname: "/map",
          $pubmaxx_anonymous_id: anonymousId,
          $pubmaxx_skip_previous_engagement: true,
        }],
        ["$pageview", {
          $pathname: "/map",
          $pubmaxx_anonymous_id: anonymousId,
          $pubmaxx_skip_previous_engagement: true,
        }],
      ]);
      expect(JSON.stringify(posthogState.captures)).not.toContain(excludedPath);
    },
  );

  it("queues only a stable template for a dynamic route", async () => {
    process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = "phc_test";
    const {
      capturePosthogPageview,
      syncPosthogConsent,
    } = await import("@/lib/posthogClient");
    const anonymousId = "$posthog_cookieless";

    syncPosthogConsent(true);
    capturePosthogPageview("/messages/private-thread", anonymousId);

    await vi.waitFor(() => {
      expect(posthogState.captures).toEqual([
        ["$pageview", {
          $pathname: "/messages/[id]",
          $pubmaxx_anonymous_id: anonymousId,
          $pubmaxx_skip_previous_engagement: true,
        }],
      ]);
    });
    expect(JSON.stringify(posthogState.captures)).not.toContain("private-thread");

    capturePosthogPageview("/messages/second-private-thread", anonymousId);
    expect(posthogState.captures).toHaveLength(2);
    expect(posthogState.captures[1]?.[1].$pathname).toBe("/messages/[id]");
    expect(JSON.stringify(posthogState.captures)).not.toContain("second-private-thread");
  });
});
