// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// PostHog feature flags (lib/featureFlags.ts). A flag read sends only the
// project token and a pseudonymous id, and answers its safe default whenever
// PostHog cannot: no token, no consent, a network error, a timeout, a refusal,
// a quota limit or a flag PostHog failed to compute.

const ANON = "anon_0123456789abcdef";
const ACCOUNT_ID = "018f47a2-8e71-7a7a-9f18-8b953d45b2da";

function flagsResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

const ON = { flags: { "new-sheet": { key: "new-sheet", enabled: true } }, errorsWhileComputingFlags: false };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
  window.localStorage.clear();
});

describe("readServerFlag", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "phc_test");
  });

  it("reads an enabled flag with only the token and a server id", async () => {
    const fetcher = vi.fn(async () => flagsResponse(ON));
    const { readServerFlag } = await import("@/lib/featureFlags.server");

    expect(await readServerFlag("new-sheet", false, { fetcher })).toBe(true);
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://eu.i.posthog.com/flags/?v=2");
    expect(JSON.parse(String(init.body))).toEqual({ api_key: "phc_test", distinct_id: "pubmaxx-server" });
  });

  it("reads a flag for a consented anonymous id", async () => {
    const fetcher = vi.fn(async () => flagsResponse(ON));
    const { readServerFlag } = await import("@/lib/featureFlags.server");

    expect(await readServerFlag("new-sheet", false, { fetcher, distinctId: ANON })).toBe(true);
    const [, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(String(init.body)).distinct_id).toBe(ANON);
  });

  it("never sends an account id: it answers the default without a request", async () => {
    const fetcher = vi.fn(async () => flagsResponse(ON));
    const { readServerFlag } = await import("@/lib/featureFlags.server");

    expect(await readServerFlag("new-sheet", false, { fetcher, distinctId: ACCOUNT_ID })).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("answers the default with no token, without a request", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "");
    vi.stubEnv("POSTHOG_PROJECT_API_KEY", "");
    const fetcher = vi.fn(async () => flagsResponse(ON));
    const { readServerFlag } = await import("@/lib/featureFlags.server");

    expect(await readServerFlag("new-sheet", true, { fetcher })).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    ["a network error", async () => { throw new TypeError("fetch failed"); }],
    ["a refusal", async () => flagsResponse({ detail: "nope" }, 503)],
    ["a body that is not JSON", async () => new Response("<html>", { status: 200 })],
    ["a quota limit", async () => flagsResponse({ ...ON, quotaLimited: ["feature_flags"] })],
    ["a flag PostHog failed to compute", async () => flagsResponse({ flags: {}, errorsWhileComputingFlags: true })],
    ["an unknown flag", async () => flagsResponse({ flags: {}, errorsWhileComputingFlags: false })],
  ])("answers the default on %s", async (_case, answer) => {
    const { readServerFlag } = await import("@/lib/featureFlags.server");

    expect(await readServerFlag("new-sheet", false, { fetcher: vi.fn(answer) })).toBe(false);
    expect(await readServerFlag("new-sheet", true, { fetcher: vi.fn(answer) })).toBe(true);
  });

  it("answers the default when PostHog does not answer in time", async () => {
    const fetcher = vi.fn((_url: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    }));
    const { readServerFlag } = await import("@/lib/featureFlags.server");

    expect(await readServerFlag("new-sheet", true, { fetcher, timeoutMs: 5 })).toBe(true);
  });

  it("reads a disabled flag as off even when the default is on", async () => {
    const fetcher = vi.fn(async () => flagsResponse({ flags: { "new-sheet": { key: "new-sheet", enabled: false } } }));
    const { readServerFlag } = await import("@/lib/featureFlags.server");

    expect(await readServerFlag("new-sheet", true, { fetcher })).toBe(false);
  });
});

describe("readBrowserFlag", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN", "phc_test");
    Object.defineProperty(window.navigator, "doNotTrack", { configurable: true, value: "0" });
  });

  it("sends nothing before consent and answers the default", async () => {
    const fetcher = vi.fn(async () => flagsResponse(ON));
    const { readBrowserFlag } = await import("@/lib/featureFlags");

    expect(await readBrowserFlag("new-sheet", false, { fetcher })).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
    expect(window.localStorage.getItem("pubmaxx:analytics-id:v1")).toBeNull();
  });

  it("sends nothing under Do-Not-Track, even with consent", async () => {
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "granted");
    Object.defineProperty(window.navigator, "doNotTrack", { configurable: true, value: "1" });
    const fetcher = vi.fn(async () => flagsResponse(ON));
    const { readBrowserFlag } = await import("@/lib/featureFlags");

    expect(await readBrowserFlag("new-sheet", false, { fetcher })).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("after consent, asks the first-party proxy once per page with the anonymous id only", async () => {
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "granted");
    window.localStorage.setItem("pubmaxx:analytics-id:v1", ANON);
    window.history.replaceState(null, "", "/map?authAttempt=abc123#access_token=SECRET");
    const fetcher = vi.fn(async () => flagsResponse(ON));
    const { readBrowserFlag } = await import("@/lib/featureFlags");

    expect(await readBrowserFlag("new-sheet", false, { fetcher })).toBe(true);
    expect(await readBrowserFlag("other-flag", true, { fetcher })).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(1);
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/ingest/flags/?v=2");
    expect(JSON.parse(String(init.body))).toEqual({ api_key: "phc_test", distinct_id: ANON });
  });

  it("asks again after a failed read instead of keeping the failure for the page", async () => {
    window.localStorage.setItem("pubmaxx:analytics-consent:v1", "granted");
    window.localStorage.setItem("pubmaxx:analytics-id:v1", ANON);
    const fetcher = vi.fn()
      .mockRejectedValueOnce(new TypeError("offline"))
      .mockResolvedValueOnce(flagsResponse(ON));
    const { readBrowserFlag } = await import("@/lib/featureFlags");

    expect(await readBrowserFlag("new-sheet", false, { fetcher })).toBe(false);
    expect(await readBrowserFlag("new-sheet", false, { fetcher })).toBe(true);
  });
});
