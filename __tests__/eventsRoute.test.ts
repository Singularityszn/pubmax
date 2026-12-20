import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/api/events/route";
import { analyticsSurfaceFromPath } from "@/lib/analyticsSurface";
import { __resetPintDrops } from "@/lib/pintDrops";
import { __resetMemoryAnalyticsReceipts } from "@/lib/analyticsReceiptStore";
import {
  crewCommittedEventToken,
  mintVerifiedAnalyticsToken,
  planDraftSavedEventToken,
} from "@/lib/verifiedAnalytics.server";
import { defined } from "@/__tests__/helpers/defined";

const VITEST_PLAN_SIGNING_SECRET = process.env.PLAN_IDEMPOTENCY_SECRET;

function post(body: string, headers: Record<string, string> = {}): Request {
  return new Request("http://localhost/api/events", {
    method: "POST",
    headers: { "content-type": "application/json", "x-real-ip": headers["x-forwarded-for"] ?? "198.51.100.90", "user-agent": "Mozilla/5.0 PubmaxxBrowser/18.0", ...headers },
    body,
  });
}

// Neutralize prod Supabase config so isEventsRateLimited always takes the
// deterministic in-memory path here — on Vercel, vitest runs under
// NODE_ENV=production with real SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY set,
// which would otherwise route these checks through the durable RPC limiter.
beforeEach(() => {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (VITEST_PLAN_SIGNING_SECRET) process.env.PLAN_IDEMPOTENCY_SECRET = VITEST_PLAN_SIGNING_SECRET;
  delete process.env.RATE_LIMIT_SALT;
  delete process.env.POSTHOG_PROJECT_API_KEY;
  delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
  __resetPintDrops();
  __resetMemoryAnalyticsReceipts();
});

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (VITEST_PLAN_SIGNING_SECRET) process.env.PLAN_IDEMPOTENCY_SECRET = VITEST_PLAN_SIGNING_SECRET;
  delete process.env.RATE_LIMIT_SALT;
  delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
});

describe("POST /api/events", () => {
  it("accepts a known event and logs a PII-free line, returning 204", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const res = await POST(
      post(
        JSON.stringify({
          name: "tonight_filter_select",
          props: { kind: "gig", secret: "drop-me" },
          path: "/tonight?ref=x",
          anonymousId: "$posthog_cookieless",
          analyticsConsent: true,
          ts: 123,
        }),
      ),
    );
    expect(res.status).toBe(204);
    expect(log).toHaveBeenCalledTimes(1);
    const line = defined(log.mock.calls[0])[0] as string;
    expect(line).toContain("[pubmax-analytics]");
    expect(line).toContain('"kind":"gig"');
    expect(line).not.toContain("secret");
    expect(line).not.toContain("drop-me");
    // path is coarsened — query dropped.
    expect(line).toContain('"path":"/tonight"');
    expect(line).not.toContain("ref=x");
  });

  it("silently drops an unknown event (204, no log)", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const res = await POST(post(JSON.stringify({ name: "totally_made_up" })));
    expect(res.status).toBe(204);
    expect(log).not.toHaveBeenCalled();
  });

  it.each([undefined, "arrived", "plan_generated"])(
    "silently drops a meaningful core action with discriminator %s",
    async (action) => {
      process.env.POSTHOG_PROJECT_API_KEY = "phc_test_project";
      const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
      vi.stubGlobal("fetch", fetchMock);
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      const res = await POST(post(JSON.stringify({
        name: "meaningful_core_action",
        props: action === undefined ? {} : { action },
        anonymousId: "$posthog_cookieless",
        analyticsConsent: true,
      })));

      expect(res.status).toBe(204);
      expect(log).not.toHaveBeenCalled();
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("fail-softs on malformed JSON without throwing", async () => {
    const res = await POST(post("{not json"));
    expect(res.status).toBe(204);
  });

  it("ignores an oversized body", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const huge = JSON.stringify({ name: "tonight_screen_view", props: { x: "y".repeat(5000) } });
    const res = await POST(post(huge));
    expect(res.status).toBe(204);
    expect(log).not.toHaveBeenCalled();
  });

  it("drops the 121st event from the same IP within a minute (204, no log)", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const body = JSON.stringify({
      name: "tonight_screen_view",
      anonymousId: "$posthog_cookieless",
      analyticsConsent: true,
    });
    const headers = { "x-forwarded-for": "203.0.113.9" };

    for (let i = 0; i < 120; i++) {
      const res = await POST(post(body, headers));
      expect(res.status).toBe(204);
    }
    expect(log).toHaveBeenCalledTimes(120);

    const overLimit = await POST(post(body, headers));
    expect(overLimit.status).toBe(204);
    expect(log).toHaveBeenCalledTimes(120); // 121st is rate-limited, never logged/recorded.
  });

  it("honors DNT: 1 server-side — no log even for a known event", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const res = await POST(
      post(JSON.stringify({ name: "tonight_screen_view" }), { dnt: "1" }),
    );
    expect(res.status).toBe(204);
    expect(log).not.toHaveBeenCalled();
  });

  it.each([
    "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/158.0.0.0 Safari/537.36",
  ])("drops a user agent that posthog-js drops: %s", async (userAgent) => {
    process.env.POSTHOG_PROJECT_API_KEY = "phc_test_project";
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const res = await POST(post(JSON.stringify({
      name: "plan_created",
      props: { count: 3 },
      path: "/plan",
      anonymousId: "$posthog_cookieless",
      analyticsConsent: true,
    }), { "user-agent": userAgent }));
    expect(res.status).toBe(204);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it("forwards a sanitized event to PostHog EU when configured", async () => {
    process.env.POSTHOG_PROJECT_API_KEY = "phc_test_project";
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    const before = Date.now();
    const res = await POST(post(
      JSON.stringify({
        name: "plan_created",
        props: { count: 3, freeText: "do not forward" },
        path: "/plan?memberToken=secret",
        anonymousId: "$posthog_cookieless",
        analyticsConsent: true,
        context: {
          entryDomain: "pubmaxxing.co.uk",
          screenWidth: 1512,
          screenHeight: 982,
          viewportWidth: 1280,
          viewportHeight: 820,
          referrer: "http://localhost/u/private-handle?ask=free-text#results",
        },
        ts: 123,
      }),
      {
        "x-forwarded-for": "203.0.113.24",
        "user-agent": "Mozilla/5.0 PubmaxxBrowser/18.0",
        referer: "https://pubmaxxing.com/plan?memberToken=secret",
      },
    ));
    const after = Date.now();

    expect(res.status).toBe(204);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://eu.i.posthog.com/capture/");
    const payload = JSON.parse(String(init.body)) as {
      api_key: string;
      event: string;
      properties: Record<string, unknown>;
      timestamp: string;
    };
    expect(payload.api_key).toBe("phc_test_project");
    expect(payload.event).toBe("plan_created");
    expect(Date.parse(payload.timestamp)).toBeGreaterThanOrEqual(before);
    expect(Date.parse(payload.timestamp)).toBeLessThanOrEqual(after);
    expect(payload.properties).toMatchObject({
      count: 3,
      path: "/plan",
      distinct_id: "$posthog_cookieless",
      $ip: "203.0.113.24",
      $raw_user_agent: "Mozilla/5.0 PubmaxxBrowser/18.0",
      $referrer: "http://localhost/u/[handle]",
      $referring_domain: "localhost",
      entry_domain: "pubmaxxing.co.uk",
      $screen_width: 1512,
      $screen_height: 982,
      $viewport_width: 1280,
      $viewport_height: 820,
    });
    expect(payload.properties.$process_person_profile).toBe(false);
    expect(JSON.stringify(payload)).not.toContain("memberToken");
    expect(JSON.stringify(payload)).not.toContain("freeText");
    expect(JSON.stringify(payload)).not.toContain("ask=");
    expect(JSON.stringify(log.mock.calls)).not.toContain("203.0.113.24");
    expect(JSON.stringify(log.mock.calls)).not.toContain("Mozilla/5.0");
  });

  it("matches cookieless browser identity for two trusted visitor addresses", async () => {
    process.env.POSTHOG_PROJECT_API_KEY = "phc_test_project";
    vi.spyOn(console, "log").mockImplementation(() => {});
    const outgoing = vi.fn().mockImplementation(() => Promise.resolve(new Response(null, { status: 200 })));
    vi.stubGlobal("fetch", outgoing);
    const before = Date.now();
    for (const address of ["198.51.100.71", "198.51.100.72"]) {
      await POST(post(JSON.stringify({
        name: "plan_created", props: { count: 3 }, path: "/plan?token=secret",
        anonymousId: "$posthog_cookieless", analyticsConsent: true,
        context: { sessionId: "old-session", entryDomain: "private.example" }, ts: 123,
      }), { "x-vercel-forwarded-for": address, "x-forwarded-for": "203.0.113.99" }));
    }
    const payloads = outgoing.mock.calls.map(([, init]) => JSON.parse(String(init.body)));
    const headers = outgoing.mock.calls.map(([, init]) => new Headers(init.headers));
    expect(headers.map((entry) => entry.get("x-forwarded-for"))).toEqual(["198.51.100.71", "198.51.100.72"]);
    expect(headers.map((entry) => entry.get("user-agent"))).toEqual(payloads.map(({ properties }) => properties.$raw_user_agent));
    expect(payloads.map((payload) => payload.properties.$ip)).toEqual(["198.51.100.71", "198.51.100.72"]);
    for (const payload of payloads) {
      expect(payload.properties).not.toHaveProperty("entry_domain");
      expect(payload.properties).toMatchObject({
        distinct_id: "$posthog_cookieless", $cookieless_mode: true,
        $process_person_profile: false, $host: "localhost",
        $raw_user_agent: "Mozilla/5.0 PubmaxxBrowser/18.0",
        $lib: "pubmaxx-events-relay", $pathname: "/plan", $current_url: "http://localhost/plan",
      });
      expect(payload.properties).not.toHaveProperty("$session_id");
      expect(Date.parse(payload.timestamp)).toBeGreaterThanOrEqual(before);
    }
  });

  it("stamps $lib but no session or URL it cannot vouch for", async () => {
    process.env.POSTHOG_PROJECT_API_KEY = "phc_test_project";
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => {});

    await POST(post(JSON.stringify({
      name: "tonight_screen_view",
      path: "/not-a-known-surface/with/depth",
      anonymousId: "$posthog_cookieless",
      analyticsConsent: true,
      context: { sessionId: "person@example.com" },
    })));

    const payload = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body));
    expect(payload.properties.$lib).toBe("pubmaxx-events-relay");
    expect(payload.properties).not.toHaveProperty("$session_id");
    expect(payload.properties).not.toHaveProperty("$current_url");
    expect(payload.properties).not.toHaveProperty("$pathname");
    expect(JSON.stringify(payload)).not.toContain("person@example.com");
  });

  it("drops malformed client context before forwarding", async () => {
    process.env.POSTHOG_PROJECT_API_KEY = "phc_test_project";
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => {});

    await POST(post(JSON.stringify({
      name: "tonight_screen_view",
      anonymousId: "$posthog_cookieless",
      analyticsConsent: true,
      context: {
        screenWidth: -1,
        screenHeight: 1_000_000,
        viewportWidth: "1280",
        viewportHeight: Number.NaN,
        referrer: "javascript:alert(document.cookie)",
        accountId: "supabase-user-id",
      },
    })));

    const payload = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body));
    expect(payload.properties).not.toHaveProperty("$screen_width");
    expect(payload.properties).not.toHaveProperty("$screen_height");
    expect(payload.properties).not.toHaveProperty("$viewport_width");
    expect(payload.properties).not.toHaveProperty("$viewport_height");
    expect(payload.properties).not.toHaveProperty("$referrer");
    expect(payload.properties).not.toHaveProperty("$referring_domain");
    expect(JSON.stringify(payload)).not.toContain("supabase-user-id");
    expect(JSON.stringify(payload)).not.toContain("javascript:");
  });

  it("uses the public PostHog project token without adding an SDK identity seam", async () => {
    process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN = "phc_public_test_project";
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => {});

    await POST(post(JSON.stringify({
      name: "user_signed_in",
      props: {
        accountId: "supabase-user-id",
        email: "person@example.com",
      },
      anonymousId: "$posthog_cookieless",
      analyticsConsent: true,
    })));

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body));
    expect(payload.api_key).toBe("phc_public_test_project");
    expect(payload.properties.distinct_id).toBe("$posthog_cookieless");
    expect(JSON.stringify(payload)).not.toContain("supabase-user-id");
    expect(JSON.stringify(payload)).not.toContain("person@example.com");
  });

  it("durably deduplicates a verified event and never forwards its token", async () => {
    process.env.POSTHOG_PROJECT_API_KEY = "phc_test_project";
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const event = {
      name: "plan_accepted" as const,
      props: { stops: 3, grounded: true, anchored: true, routeReady: true, source: "near" },
    };
    const deliveryToken = mintVerifiedAnalyticsToken(event, "plan:dedupe", new Date().toISOString());
    const body = JSON.stringify({
      ...event,
      deliveryToken,
      path: "/plan",
      anonymousId: "$posthog_cookieless",
      analyticsConsent: true,
    });

    const first = await POST(post(body));
    const replay = await POST(post(body));

    expect(first.headers.get("x-analytics-delivery")).toBe("delivered");
    expect(replay.headers.get("x-analytics-delivery")).toBe("delivered");
    expect(log).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(log.mock.calls)).not.toContain(deliveryToken);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const providerPayload = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body));
    expect(providerPayload.properties.$insert_id).toMatch(/^[0-9a-f-]{36}$/);
    expect(JSON.stringify(providerPayload)).not.toContain(deliveryToken);
  });

  it("uses a fresh timestamp for delayed verified delivery", async () => {
    process.env.POSTHOG_PROJECT_API_KEY = "phc_test_project";
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => {});
    const event = { name: "plan_completed" as const, props: { ending: "get_home" } };
    const occurredAt = new Date(Date.now() - 2 * 24 * 60 * 60 * 1_000).toISOString();
    const deliveryToken = mintVerifiedAnalyticsToken(event, "completion:delayed", occurredAt);

    const response = await POST(post(JSON.stringify({
      ...event,
      deliveryToken,
      anonymousId: "$posthog_cookieless",
      analyticsConsent: true,
    })));

    expect(response.headers.get("x-analytics-delivery")).toBe("delivered");
    const providerPayload = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body));
    expect(Date.parse(providerPayload.timestamp)).toBeGreaterThan(Date.parse(occurredAt));
  });

  it("retains a verified event for retry when the trusted signing key is temporarily unavailable", async () => {
    const event = {
      name: "plan_accepted" as const,
      props: { stops: 3, grounded: true, anchored: true, routeReady: true, source: "near" },
    };
    process.env.PLAN_IDEMPOTENCY_SECRET = "configured-random-signing-key-0123456789abcdef";
    const deliveryToken = mintVerifiedAnalyticsToken(event, "plan:key-outage", new Date().toISOString());
    process.env.SUPABASE_URL = "https://example.supabase.co";
    process.env.SUPABASE_SERVICE_ROLE_KEY = "service-role-key";
    delete process.env.PLAN_IDEMPOTENCY_SECRET;

    const response = await POST(post(JSON.stringify({
      ...event,
      deliveryToken,
      anonymousId: "$posthog_cookieless",
      analyticsConsent: true,
    })));

    expect(response.status).toBe(204);
    expect(response.headers.get("x-analytics-delivery")).toBe("retry");
  });

  it("delivers server-verified draft and join outcomes", async () => {
    process.env.POSTHOG_PROJECT_API_KEY = "phc_test_project";
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => {});
    const occurredAt = new Date().toISOString();
    const draft = {
      name: "plan_draft_saved" as const,
      props: { stops: 1, grounded: true, anchored: true, routeReady: false, source: "tonight" },
    };
    const crew = {
      name: "crew_committed" as const,
      props: { source: "shared-plan", participants: 3, routeReady: true },
    };

    const draftResponse = await POST(post(JSON.stringify({
      ...draft,
      deliveryToken: planDraftSavedEventToken({ planId: "plan-draft", savedAt: occurredAt, source: "tonight" }),
      anonymousId: "$posthog_cookieless",
      analyticsConsent: true,
    })));
    const crewResponse = await POST(post(JSON.stringify({
      ...crew,
      deliveryToken: crewCommittedEventToken({
        planId: "plan-one",
        nightKey: "2026-08-21",
        committedAt: occurredAt,
        participants: 3,
        routeReady: true,
      }),
      anonymousId: "$posthog_cookieless",
      analyticsConsent: true,
    })));

    expect(draftResponse.headers.get("x-analytics-delivery")).toBe("delivered");
    expect(crewResponse.headers.get("x-analytics-delivery")).toBe("delivered");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    {
      name: "plan_draft_saved",
      props: { stops: 1, grounded: true, anchored: true, routeReady: false, source: "near" },
    },
    {
      name: "crew_committed",
      props: { source: "shared-plan", participants: 2, routeReady: true },
    },
  ])("rejects spoofed verified outcome $name without a server token", async (event) => {
    process.env.POSTHOG_PROJECT_API_KEY = "phc_test_project";
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    const response = await POST(post(JSON.stringify({
      ...event,
      anonymousId: "$posthog_cookieless",
      analyticsConsent: true,
    })));

    expect(response.headers.get("x-analytics-delivery")).toBe("discard");
    expect(log).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects spoofed acceptance and completion events without a server token", async () => {
    process.env.POSTHOG_PROJECT_API_KEY = "phc_test_project";
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    const response = await POST(post(JSON.stringify({
      name: "plan_completed",
      props: { ending: "get_home" },
      anonymousId: "$posthog_cookieless",
      analyticsConsent: true,
    })));

    expect(response.headers.get("x-analytics-delivery")).toBe("discard");
    expect(log).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("templates dynamic paths before logging or forwarding", async () => {
    expect(analyticsSurfaceFromPath("/u/night_owl?token=secret")).toBe("/u/[handle]");
    expect(analyticsSurfaceFromPath("/plan/6ab5ca40-836b-4970-9477-d1779fdd31ab")).toBe("/plan/[id]");
    expect(analyticsSurfaceFromPath("/messages/private-thread")).toBe("/messages/[id]");
    expect(analyticsSurfaceFromPath("/rounds/secret-share-code")).toBe("/rounds/[code]");
    expect(analyticsSurfaceFromPath("/privacy")).toBeNull();
    expect(analyticsSurfaceFromPath("/unknown/private-value")).toBeNull();
  });

  it("does not log or forward when analytics consent is absent", async () => {
    process.env.POSTHOG_PROJECT_API_KEY = "phc_test_project";
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    await POST(post(JSON.stringify({ name: "tonight_screen_view", path: "/tonight" })));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });

  it.each([
    ["web", "Mozilla/5.0 PubmaxxBrowser/18.0", "web"],
    ["ios", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 PUBMAXXING-App", "ios"],
    ["windows-phone", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 PUBMAXXING-App", "ios"],
    [undefined, "Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/131.0 Mobile PUBMAXXING-App", "android"],
    [{ os: "ios" }, "Mozilla/5.0 PubmaxxBrowser/18.0", "web"],
  ])("a sent platform %j with user agent %s says %s", async (platform, userAgent, expected) => {
    process.env.POSTHOG_PROJECT_API_KEY = "phc_test_project";
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "log").mockImplementation(() => {});

    await POST(post(JSON.stringify({
      name: "pwa_standalone_launch",
      props: { platform: "ios-safari" },
      anonymousId: "$posthog_cookieless",
      analyticsConsent: true,
      platform,
    }), { "user-agent": userAgent }));

    const payload = JSON.parse(String((fetchMock.mock.calls[0]?.[1] as RequestInit).body));
    expect(payload.properties.platform).toBe(expected);
  });

  it("fails soft when PostHog is unavailable", async () => {
    process.env.POSTHOG_PROJECT_API_KEY = "phc_test_project";
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    const res = await POST(post(JSON.stringify({
      name: "tonight_screen_view",
      anonymousId: "$posthog_cookieless",
      analyticsConsent: true,
    })));

    expect(res.status).toBe(204);
    expect(log).toHaveBeenCalledTimes(1);
  });
});
