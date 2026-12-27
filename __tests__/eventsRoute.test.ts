import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { POST } from "@/app/api/events/route";
import { __resetPintDrops } from "@/lib/pintDrops";
import { __resetMemoryAnalyticsReceipts } from "@/lib/analyticsReceiptStore";
import {
  completionLoopEventTokens, crewCommittedEventToken, planAcceptedEventTokens, planDraftSavedEventToken,
} from "@/lib/verifiedAnalytics.server";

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
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (VITEST_PLAN_SIGNING_SECRET) process.env.PLAN_IDEMPOTENCY_SECRET = VITEST_PLAN_SIGNING_SECRET;
  delete process.env.RATE_LIMIT_SALT;
  delete process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
});

describe("POST /api/events", () => {
  it("forwards a verified group night once per outcome, even when the browser resends it", async () => {
    vi.stubEnv("POSTHOG_PROJECT_API_KEY", "phc_test_project");
    const capture = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", capture);
    vi.spyOn(console, "log").mockImplementation(() => {});
    const at = new Date().toISOString();
    const planId = "private-night";
    const outcomes = [
      {
        name: "plan_draft_saved",
        props: { stops: 1, grounded: true, anchored: true, routeReady: false, source: "tonight" },
        deliveryToken: planDraftSavedEventToken({ planId, savedAt: at, source: "tonight" }),
      },
      {
        name: "plan_accepted",
        props: { stops: 3, grounded: true, anchored: true, routeReady: true, source: "near" },
        deliveryToken: planAcceptedEventTokens({ planId, acceptedAt: at, anchored: true, source: "near" }).planAccepted,
      },
      {
        name: "crew_committed",
        props: { source: "shared-plan", participants: 2, routeReady: true },
        deliveryToken: crewCommittedEventToken({ planId, nightKey: at.slice(0, 10), committedAt: at, participants: 2, routeReady: true }),
      },
      {
        name: "plan_completed",
        props: { ending: "get_home", crewNight: true },
        deliveryToken: completionLoopEventTokens({ completionId: "private-ending", completedAt: at, ending: "get_home", crewNight: true }).planCompleted,
      },
    ];
    const ids = new Set<string>();
    for (const outcome of outcomes) {
      const body = JSON.stringify({ ...outcome, path: "/plan", anonymousId: "$posthog_cookieless", analyticsConsent: true });
      const first = await POST(post(body));
      expect(first.headers.get("x-analytics-delivery"), outcome.name).toBe("delivered");
      const replay = await POST(post(body));
      expect(replay.headers.get("x-analytics-delivery")).toBe("delivered");
      expect(capture).toHaveBeenCalledTimes(1);
      const payload = JSON.parse(capture.mock.calls[0]![1].body);
      expect(payload).toMatchObject({ event: outcome.name, properties: outcome.props });
      expect(payload.properties.$insert_id).toEqual(expect.any(String));
      ids.add(payload.properties.$insert_id);
      expect(JSON.stringify(payload)).not.toMatch(/private-night|private-ending|deliveryToken/);
      capture.mockClear();
    }
    expect(ids.size).toBe(outcomes.length);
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

  it("does not log or forward when analytics consent is absent", async () => {
    process.env.POSTHOG_PROJECT_API_KEY = "phc_test_project";
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const log = vi.spyOn(console, "log").mockImplementation(() => {});

    await POST(post(JSON.stringify({ name: "tonight_screen_view", path: "/tonight" })));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
  });
});
