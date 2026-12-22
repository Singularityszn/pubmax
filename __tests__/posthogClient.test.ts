import { describe, expect, it, vi } from "vitest";
import type { CaptureResult } from "posthog-js";

import {
  posthogBrowserConfig,
  sanitizePosthogEvent,
} from "@/lib/posthogClient";
import { currentAnalyticsAttributionProps } from "@/lib/analyticsAttribution.mjs";

const UUID = "018f47a2-8e71-7a7a-9f18-8b953d45b2da";

describe("PostHog browser privacy boundary", () => {
  it("keeps bounded engagement and coarse paths on page exits", () => {
    const event: CaptureResult = {
      uuid: UUID,
      event: "$pageleave",
      properties: {
        distinct_id: "$posthog_cookieless",
        $pathname: "/plan/private-plan",
        $current_url: "https://pubmaxxing.com/plan/private-plan?invite=secret#token",
        $pageview_id: UUID,
        $prev_pageview_id: UUID,
        $prev_pageview_pathname: "/plan/private-plan",
        $prev_pageview_duration: 12.5,
        $prev_pageview_max_content_percentage: 0.75,
        $prev_pageview_last_scroll_percentage: 0.5,
        $prev_pageview_last_content_percentage: Infinity,
        $prev_pageview_max_scroll_percentage: -1,
        $prev_pageview_max_scroll: "private text",
        title: "Private plan name",
        $set: { email: "person@example.com" },
      },
    };
    const clean = sanitizePosthogEvent(event);
    expect(clean?.event).toBe("$pageleave");
    expect(clean?.properties).toMatchObject({
      $pathname: "/plan/[id]",
      $current_url: "https://pubmaxxing.com/plan/[id]",
      $pageview_id: UUID,
      $prev_pageview_id: UUID,
      $prev_pageview_pathname: "/plan/[id]",
      $prev_pageview_duration: 12.5,
      $prev_pageview_max_content_percentage: 0.75,
      $prev_pageview_last_scroll_percentage: 0.5,
    });
    expect(clean?.properties).not.toHaveProperty("$prev_pageview_last_content_percentage");
    expect(clean?.properties).not.toHaveProperty("$prev_pageview_max_scroll_percentage");
    expect(JSON.stringify(clean)).not.toMatch(/private-plan|secret|token|private text|Private plan name|person@example/);
  });

  it.each(["/admin", "/activity", "/messages/private-thread", "/u/you", "/profile", "/unknown"])(
    "does not send exit measurements for %s",
    (pathname) => {
      expect(sanitizePosthogEvent({
        uuid: UUID,
        event: "$pageleave",
        properties: {
          distinct_id: "$posthog_cookieless",
          $pathname: pathname,
          $prev_pageview_pathname: pathname,
          $prev_pageview_id: UUID,
          $prev_pageview_duration: 10,
        },
      })).toBeNull();
    },
  );

  it.each([
    ["/messages/secret-thread", "/messages/[id]"], ["/u/night_owl", "/u/[handle]"],
    ["/activity", "/activity"], ["/you", "/you"], ["/profile", "/profile"],
  ])("keeps only a coarse pageview for %s", (path, coarse) => {
    const clean = sanitizePosthogEvent({ uuid: UUID, event: "$pageview", properties: {
      distinct_id: "$posthog_cookieless", $pubmaxx_anonymous_id: "$posthog_cookieless",
      $pathname: path, $current_url: `https://pubmaxxing.com${path}?token=secret`,
      $pageview_id: UUID, $prev_pageview_id: UUID, $prev_pageview_duration: 12,
      $prev_pageview_max_scroll_percentage: 0.9,
    } });
    expect(clean?.properties.$pathname).toBe(coarse);
    expect(clean?.properties.$current_url).toBe(`https://pubmaxxing.com${coarse}`);
    expect(Object.keys(clean!.properties).filter(key => /pageview_|scroll|duration/.test(key))).toEqual([]);
  });

  it("keeps bounded campaign labels and drops click, language and timezone properties", () => {
    const clean = sanitizePosthogEvent({ uuid: UUID, event: "$pageview", properties: {
      distinct_id: "$posthog_cookieless", $pubmaxx_anonymous_id: "$posthog_cookieless", $pathname: "/map",
      utm_source: "poster", utm_medium: "qr", utm_campaign: "winter", utm_content: "beer-mat", utm_term: "cheap-pints",
      utm_id: "unique-click", gclid: "unique-click", fbclid: "unique-click", ttclid: "unique-click",
      $browser_language: "en-GB", $browser_language_prefix: "en", $timezone: "Europe/London", $timezone_offset: 0,
    } });
    expect(clean?.properties).toMatchObject({ utm_source: "poster", utm_medium: "qr", utm_campaign: "winter", utm_content: "beer-mat", utm_term: "cheap-pints" });
    expect(JSON.stringify(clean)).not.toMatch(/unique-click|browser_language|timezone/);
    const unsafe = sanitizePosthogEvent({ uuid: UUID, event: "$pageview", properties: {
      distinct_id: "$posthog_cookieless", $pubmaxx_anonymous_id: "$posthog_cookieless", $pathname: "/map",
      utm_source: "person@example.com", utm_medium: "x".repeat(101), utm_campaign: "private text",
    } });
    expect(Object.keys(unsafe!.properties).filter(key => key.startsWith("utm_"))).toEqual([]);
  });

  it("drops previous engagement after an excluded route interrupts a visit", () => {
    const clean = sanitizePosthogEvent({
      uuid: UUID,
      event: "$pageview",
      properties: {
        distinct_id: "$posthog_cookieless",
        $pubmaxx_anonymous_id: "$posthog_cookieless",
        $pathname: "/map",
        $pageview_id: UUID,
        $prev_pageview_pathname: "/tonight",
        $prev_pageview_id: UUID,
        $prev_pageview_duration: 20,
        $pubmaxx_skip_previous_engagement: true,
      },
    });
    expect(clean?.properties.$pageview_id).toBe(UUID);
    expect(clean?.properties).not.toHaveProperty("$prev_pageview_duration");
    expect(clean?.properties).not.toHaveProperty("$pubmaxx_skip_previous_engagement");
  });

  it("drops browser autocapture and unregistered custom events", () => {
    const event: CaptureResult = {
      uuid: UUID,
      event: "$autocapture",
      properties: {
        token: "phc_public",
        distinct_id: UUID,
        $current_url: "https://pubmaxxing.com/map?email=person@example.com",
      },
    };

    expect(sanitizePosthogEvent(event)).toBeNull();
    expect(sanitizePosthogEvent({
      ...event,
      event: "unregistered_product_event",
    })).toBeNull();
  });

  it("keeps standard device, screen, referrer, and campaign context on explicit pageviews", () => {
    const anonymousId = "$posthog_cookieless";
    const event: CaptureResult = {
      uuid: UUID,
      event: "$pageview",
      timestamp: new Date("2026-07-28T12:00:00.000Z"),
      properties: {
        token: "phc_public",
        distinct_id: anonymousId,
        $device_id: anonymousId,
        $pubmaxx_anonymous_id: anonymousId,
        $pathname: "/map",
        $current_url: "https://pubmaxxing.com/map?utm_source=newsletter",
        $referrer: "https://example.com/pub-guide?ask=free-text",
        $referring_domain: "example.com",
        $browser: "Safari",
        $browser_version: 18,
        $os: "Mac OS X",
        $os_version: "15.5",
        $device_type: "Desktop",
        $screen_width: 1512,
        $screen_height: 982,
        $viewport_width: 1280,
        $viewport_height: 820,
        utm_source: "newsletter",
        $set: { email: "person@example.com" },
        $set_once: { account_id: "supabase-user-id" },
        $screen_name: "person@example.com",
        account_id: "supabase-user-id",
      },
    };

    expect(sanitizePosthogEvent(event)).toEqual({
      uuid: UUID,
      event: "$pageview",
      timestamp: new Date("2026-07-28T12:00:00.000Z"),
      properties: {
        ...currentAnalyticsAttributionProps(),
        platform: "web",
        token: "phc_public",
        distinct_id: anonymousId,
        $device_id: anonymousId,
        $pathname: "/map",
        $current_url: "https://pubmaxxing.com/map",
        $referrer: "https://example.com",
        $referring_domain: "example.com",
        $browser: "Safari",
        $browser_version: 18,
        $os: "Mac OS X",
        $os_version: "15.5",
        $device_type: "Desktop",
        $screen_width: 1512,
        $screen_height: 982,
        $viewport_width: 1280,
        $viewport_height: 820,
        utm_source: "newsletter",
      },
    });
  });

  it.each([
    ["the web", "web", undefined],
    ["the iOS shell", "ios", "ios"],
    ["the Android shell", "android", "android"],
  ])("a pageview from %s says %s, whatever the event claims", (_name, expected, bridge) => {
    const anonymousId = "$posthog_cookieless";
    if (bridge) {
      (globalThis as { window?: unknown }).window = {
        Capacitor: { isNativePlatform: () => true, getPlatform: () => bridge },
      };
    }
    try {
      const sanitized = sanitizePosthogEvent({
        uuid: UUID,
        event: "$pageview",
        properties: {
          distinct_id: anonymousId,
          $pubmaxx_anonymous_id: anonymousId,
          $pathname: "/map",
          platform: "windows-phone",
        },
      });
      expect(sanitized?.properties.platform).toBe(expected);
    } finally {
      delete (globalThis as { window?: unknown }).window;
    }
  });

  it.each([
    ["/rounds/secret-share-code", "/rounds/[code]"],
    ["/plan/6ab5ca40-836b-4970-9477-d1779fdd31ab", "/plan/[id]"],
  ])("coarsens dynamic pageview path %s before egress", (pathname, expected) => {
    const anonymousId = "$posthog_cookieless";
    const event: CaptureResult = {
      uuid: UUID,
      event: "$pageview",
      properties: {
        token: "phc_public",
        distinct_id: anonymousId,
        $device_id: anonymousId,
        $pubmaxx_anonymous_id: anonymousId,
        $pathname: pathname,
      },
    };

    const sanitized = sanitizePosthogEvent(event);
    expect(sanitized?.properties.$pathname).toBe(expected);
    expect(JSON.stringify(sanitized)).not.toContain(pathname.split("/").at(-1));
  });

  it.each([
    "/map?sel=venue-secret#sheet",
    "/admin",
    "/admin/community-prices",
    "/unknown/private-value",
    "/u/night_owl%2Fprivate",
  ])("drops unsafe or unknown pageview path %s", (pathname) => {
    const anonymousId = "$posthog_cookieless";
    const event: CaptureResult = {
      uuid: UUID,
      event: "$pageview",
      properties: {
        token: "phc_public",
        distinct_id: anonymousId,
        $device_id: anonymousId,
        $pubmaxx_anonymous_id: anonymousId,
        $pathname: pathname,
      },
    };

    expect(sanitizePosthogEvent(event)).toBeNull();
  });

  it("removes exception messages, foreign frames, URLs, person props, and arbitrary context", () => {
    const anonymousId = "$posthog_cookieless";
    const event: CaptureResult = {
      uuid: UUID,
      event: "$exception",
      timestamp: new Date("2026-07-26T12:00:00.000Z"),
      properties: {
        token: "phc_public",
        distinct_id: anonymousId,
        $device_id: anonymousId,
        $browser: "Chrome",
        $os: "Windows",
        $device_type: "Desktop",
        $screen_width: 1920,
        $screen_height: 1080,
        $current_url: "https://pubmaxxing.com/map?token=secret",
        $pathname: "/map",
        $exception_message: "Failed for person@example.com",
        $exception_list: [
          {
            type: "TypeError",
            value: "Account person@example.com failed",
            stacktrace: {
              frames: [
                {
                  filename: "https://pubmaxxing.com/private/person@example.com",
                  function: "load-person@example.com",
                },
              ],
            },
          },
          {
            type: "person@example.com",
            value: "secret",
          },
        ],
        account_id: "supabase-user-id",
        email: "person@example.com",
      },
      $set: { email: "person@example.com" },
    };

    expect(sanitizePosthogEvent(event)).toEqual({
      uuid: UUID,
      event: "$exception",
      timestamp: new Date("2026-07-26T12:00:00.000Z"),
      properties: {
        ...currentAnalyticsAttributionProps(),
        platform: "web",
        token: "phc_public",
        distinct_id: anonymousId,
        $device_id: anonymousId,
        $browser: "Chrome",
        $os: "Windows",
        $device_type: "Desktop",
        $screen_width: 1920,
        $screen_height: 1080,
        $pathname: "/map",
        $exception_list: [
          { type: "TypeError", value: "Redacted (/map)" },
          { type: "Error", value: "Redacted (/map)" },
        ],
      },
    });
  });

  it("keeps only bounded first-party frames, never a query, another origin or context", () => {
    vi.stubGlobal("window", { location: { origin: "https://pubmaxxing.com" } });
    try {
      const chunk = (n: number) => ({
        platform: "web:javascript",
        filename: `https://pubmaxxing.com/_next/static/chunks/${n}.js?dpl=dpl_secret#hash`,
        function: `fn${n}`,
        lineno: n,
        colno: 7,
        in_app: true,
        context_line: "const email = 'person@example.com'",
        pre_context: ["secret"],
        vars: { email: "person@example.com" },
        chunk_id: "chunk",
      });
      const sanitized = sanitizePosthogEvent({
        uuid: UUID,
        event: "$exception",
        properties: {
          distinct_id: "$posthog_cookieless",
          $pathname: "/map",
          $exception_list: [{
            type: "TypeError",
            value: "Account person@example.com failed",
            stacktrace: {
              type: "raw",
              frames: [
                { filename: "chrome-extension://abc/content.js", function: "inject", lineno: 1, colno: 1 },
                { filename: "https://evil.example/_next/static/chunks/x.js", function: "x", lineno: 1, colno: 1 },
                { filename: "https://pubmaxxing.com/plan/abc-123?invite=secret", function: "inline", lineno: 1, colno: 1 },
                ...Array.from({ length: 35 }, (_, index) => chunk(index + 1)),
                {
                  filename: "https://pubmaxxing.com/_next/static/chunks/last.js",
                  function: "person@example.com",
                  lineno: "12",
                  colno: -1,
                },
              ],
            },
          }],
        },
      });

      const exception = (sanitized?.properties.$exception_list as Array<Record<string, unknown>>)[0] ?? {};
      expect(exception.value).toBe("Redacted (/map)");
      const frames = (exception.stacktrace as { type: string; frames: Array<Record<string, unknown>> }).frames;
      expect((exception.stacktrace as { type: string }).type).toBe("raw");
      expect(frames).toHaveLength(30);
      expect(frames[0]).toEqual({
        platform: "web:javascript",
        filename: "https://pubmaxxing.com/_next/static/chunks/7.js",
        function: "fn7",
        lineno: 7,
        colno: 7,
        in_app: true,
      });
      expect(frames.at(-1)).toEqual({
        platform: "web:javascript",
        filename: "https://pubmaxxing.com/_next/static/chunks/last.js",
        function: "?",
        lineno: 12,
        in_app: true,
      });
      expect(JSON.stringify(sanitized)).not.toMatch(/person@example\.com|secret|dpl_|evil|extension|plan|context|vars|chunk_id/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("separates crashes by coarse surface so one JS type is not one issue", () => {
    const anonymousId = "$posthog_cookieless";
    const crashOn = (pathname: string, currentUrl: string): CaptureResult => ({
      uuid: UUID,
      event: "$exception",
      properties: {
        distinct_id: anonymousId,
        $device_id: anonymousId,
        $pathname: pathname,
        $current_url: currentUrl,
        $exception_list: [{ type: "TypeError", value: "person@example.com" }],
      },
    });

    const onMap = sanitizePosthogEvent(crashOn("/map", "https://pubmaxxing.com/map"));
    const onPlan = sanitizePosthogEvent(crashOn("/plan", "https://pubmaxxing.com/plan"));

    expect(onMap?.properties.$exception_list).toEqual([
      { type: "TypeError", value: "Redacted (/map)" },
    ]);
    expect(onPlan?.properties.$exception_list).toEqual([
      { type: "TypeError", value: "Redacted (/plan)" },
    ]);
    // Error tracking fingerprints on type + message. Equal messages would make
    // these one permanently unreadable issue.
    expect(onMap?.properties.$exception_list).not.toEqual(
      onPlan?.properties.$exception_list,
    );
  });

  it("templates dynamic segments and stays redacted on an unknown surface", () => {
    const anonymousId = "$posthog_cookieless";
    const sanitize = (pathname: string, currentUrl: string) =>
      sanitizePosthogEvent({
        uuid: UUID,
        event: "$exception",
        properties: {
          distinct_id: anonymousId,
          $device_id: anonymousId,
          $pathname: pathname,
          $current_url: currentUrl,
          $exception_list: [{ type: "Error", value: "secret" }],
        },
      });

    const dynamic = sanitize(
      "/u/person@example.com",
      "https://pubmaxxing.com/u/person@example.com",
    );
    expect(dynamic).toBeNull();

    const unknown = sanitize(
      "/internal/person@example.com",
      "https://pubmaxxing.com/internal/person@example.com",
    );
    expect(unknown?.properties.$exception_list).toEqual([
      { type: "Error", value: "Redacted" },
    ]);
    expect(unknown?.properties.$pathname).toBeUndefined();
  });

  it("recovers the surface from the current URL when $pathname is absent", () => {
    const anonymousId = "$posthog_cookieless";
    const sanitized = sanitizePosthogEvent({
      uuid: UUID,
      event: "$exception",
      properties: {
        distinct_id: anonymousId,
        $device_id: anonymousId,
        $current_url: "https://pubmaxxing.com/pint-index?token=secret",
        $exception_list: [{ type: "RangeError", value: "secret" }],
      },
    });

    expect(sanitized?.properties.$exception_list).toEqual([
      { type: "RangeError", value: "Redacted (/pint-index)" },
    ]);
    expect(sanitized?.properties.$current_url).toBeUndefined();
  });

  it("drops exceptions without an SDK-generated anonymous distinct id", () => {
    const event: CaptureResult = {
      uuid: UUID,
      event: "$exception",
      properties: {
        token: "phc_public",
        distinct_id: "account-person@example.com",
        $exception_list: [{ type: "Error", value: "secret" }],
      },
    };

    expect(sanitizePosthogEvent(event)).toBeNull();
  });

  it("keeps only closed web vital fields and strips query-bearing URLs", () => {
    const anonymousId = "$posthog_cookieless";
    const event: CaptureResult = {
      uuid: UUID,
      event: "$web_vitals",
      timestamp: new Date("2026-07-29T12:00:00.000Z"),
      properties: {
        token: "phc_public",
        distinct_id: anonymousId,
        $device_id: anonymousId,
        $browser: "Firefox",
        $os: "Linux",
        $device_type: "Desktop",
        $screen_width: 1440,
        $screen_height: 900,
        $pathname: "/map",
        $current_url: "https://pubmaxxing.com/map?memberToken=secret",
        $referrer: "https://pubmaxxing.com/u/private-handle?ask=free-text",
        $initial_referrer: "https://pubmaxxing.com/rounds/secret-code?member=secret",
        $web_vitals_LCP_value: 1234,
        $web_vitals_LCP_event: {
          name: "LCP",
          value: 1234,
          rating: "good",
          $current_url: "https://pubmaxxing.com/pal?ask=free-text",
          attribution: {
            interactionTarget: "main[data-member='secret']",
          },
        },
        $web_vitals_secret_event: {
          freeText: "do not forward",
        },
      },
      $set: {
        $current_url: "https://pubmaxxing.com/pal?ask=free-text",
      },
      $set_once: {
        $initial_current_url: "https://pubmaxxing.com/map?memberToken=secret",
      },
      $unset: ["private_profile_field"],
    };

    expect(sanitizePosthogEvent(event)).toEqual({
      uuid: UUID,
      event: "$web_vitals",
      timestamp: new Date("2026-07-29T12:00:00.000Z"),
      properties: {
        ...currentAnalyticsAttributionProps(),
        platform: "web",
        token: "phc_public",
        distinct_id: anonymousId,
        $device_id: anonymousId,
        $browser: "Firefox",
        $os: "Linux",
        $device_type: "Desktop",
        $screen_width: 1440,
        $screen_height: 900,
        $pathname: "/map",
        $current_url: "https://pubmaxxing.com/map",
        $referrer: "https://pubmaxxing.com/u/[handle]",
        $initial_referrer: "https://pubmaxxing.com/rounds/[code]",
        $web_vitals_LCP_value: 1234,
        $web_vitals_LCP_event: {
          name: "LCP",
          value: 1234,
          rating: "good",
        },
      },
    });
  });

  it.each([
    ["main>div.mapSkeletonInner", "div.mapSkeletonInner"],
    ["#main>div.venueTabs.is-open", "div.venueTabs.is-open"],
    ["div.card>#message-from-someone", undefined],
    ["div.card>li.min-h-11.venue-yl1a48.venueRow", "li.venueRow"],
    ["div.card>li.venue-yl1a48", undefined],
    ["div.card>main[data-member='secret']", undefined],
  ])("names the moved element of %s as %s", (largestShiftTarget, element) => {
    const sent = sanitizePosthogEvent({
      uuid: UUID,
      event: "$web_vitals",
      properties: {
        token: "phc_public",
        distinct_id: "$posthog_cookieless",
        $pathname: "/map",
        $web_vitals_CLS_value: 0.2,
        $web_vitals_CLS_event: { name: "CLS", value: 0.2, rating: "needs-improvement", attribution: { largestShiftTarget } },
      },
    });
    expect(sent?.properties.$web_vitals_CLS_event).toEqual({
      name: "CLS", value: 0.2, rating: "needs-improvement", ...(element ? { element } : {}),
    });
  });

  it("uses cookieless identity with no persistent device resolver", () => {
    expect(posthogBrowserConfig).toMatchObject({ cookieless_mode: "always", disable_persistence: true });
    expect(posthogBrowserConfig).not.toHaveProperty("get_device_id");
  });

  it("enables standard product analytics with replay, heatmaps, flags, and surveys off", () => {
    expect(posthogBrowserConfig).toMatchObject({
      api_host: "/ingest",
      ui_host: "https://eu.posthog.com",
      capture_exceptions: true,
      autocapture: false,
      rageclick: false,
      capture_pageview: false,
      capture_pageleave: true,
      capture_performance: { web_vitals: true, web_vitals_attribution: ["INP", "LCP", "CLS"] },
      capture_heatmaps: false,
      capture_dead_clicks: false,
      disable_session_recording: true,
      disable_surveys: true,
      disable_product_tours: true,
      disable_conversations: true,
      disable_external_dependency_loading: false,
      request_batching: true,
      persistence: "memory",
      save_campaign_params: false,
      save_referrer: true,
      opt_in_site_apps: false,
      person_profiles: "never",
      advanced_disable_flags: true,
      disable_capture_url_hashes: true,
      opt_out_capturing_by_default: false,
      opt_out_persistence_by_default: true,
      respect_dnt: true,
    });
    expect(posthogBrowserConfig).not.toHaveProperty("session_recording");
    expect(posthogBrowserConfig.before_send).toEqual(expect.any(Function));
  });
});
