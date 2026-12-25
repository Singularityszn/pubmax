import { readFileSync } from "node:fs";
import { join } from "node:path";

import { NextRequest } from "next/server";
import { unstable_doesMiddlewareMatch } from "next/experimental/testing/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { config, securityProxy } from "@/proxy";

beforeEach(() => {
  vi.stubEnv("VERCEL_URL", "");
  vi.stubEnv("VERCEL_BRANCH_URL", "");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

function request(
  host: string,
  path = "/u/you",
  headers: Record<string, string> = {},
): NextRequest {
  return new NextRequest(`https://request-origin.invalid:3210${path}`, {
    headers: { host, ...headers },
  });
}

function expectCanonicalRedirect(
  response: Response,
  location: string,
): void {
  expect(response.status).toBe(308);
  expect(response.headers.get("location")).toBe(location);
}

describe("Vercel production host canonicalisation", () => {
  it("permanently redirects production Vercel hosts with path and query intact", () => {
    vi.stubEnv("VERCEL_ENV", "production");

    const response = securityProxy(
      request(
        "chengdu-pubmax69.vercel.app",
        "/map/where?sel=venue-xjf3n0&next=%2Fu%2Fyou",
      ),
    );

    expectCanonicalRedirect(
      response,
      "https://pubmaxxing.com/map/where?sel=venue-xjf3n0&next=%2Fu%2Fyou",
    );
    expect(response.headers.get("x-robots-tag")).toBe("noindex");
  });
});

// A scheduled job arrives on the deployment's own generated host and does not
// follow a redirect, so a 308 here is the job not running at all. The scheduled
// paths are read from the shipped vercel.json rather than restated, because a
// cron added there is exactly the one a hand-written list would miss.
const scheduledCronPaths: string[] = (
  JSON.parse(
    readFileSync(join(process.cwd(), "vercel.json"), "utf8"),
  ) as { crons?: { path?: unknown }[] }
).crons!.map((cron) => {
  expect(typeof cron.path).toBe("string");
  return cron.path as string;
});

function expectServedWithoutRedirect(response: Response): void {
  expect(response.status).toBe(200);
  expect(response.headers.get("location")).toBeNull();
  expect(response.headers.get("x-middleware-next")).toBe("1");
}

describe("API callers on a generated Vercel host", () => {
  beforeEach(() => {
    vi.stubEnv("VERCEL_ENV", "production");
    vi.stubEnv("SUPABASE_URL", "https://example.test");
    vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "sb_" + "secret_fake");
    vi.stubEnv("ADMIN_TOKEN", "fake");
    vi.stubEnv("RATE_LIMIT_SALT", "fake".repeat(12));
  });

  it.each(scheduledCronPaths)(
    "serves scheduled path %s on the first request instead of redirecting",
    (path) => {
      expectServedWithoutRedirect(
        securityProxy(request("chengdu-pubmax69.vercel.app", path)),
      );
    },
  );

  it("still runs the proxy for a scheduled path on a generated host", () => {
    expect(
      unstable_doesMiddlewareMatch({
        config,
        url: "https://chengdu-pubmax69.vercel.app/api/cron/freshness-audit",
        headers: { host: "chengdu-pubmax69.vercel.app" },
      }),
    ).toBe(true);
  });
});
