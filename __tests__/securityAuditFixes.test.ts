import { execSync } from "node:child_process";

import { afterEach, describe, expect, it, vi } from "vitest";

const createSocialOAuthStartMock = vi.hoisted(() => vi.fn());
const admissionState = vi.hoisted(() => ({ limited: false }));

vi.mock("@/lib/serverEnv", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/serverEnv")>();
  return { ...actual, assertServerEnv: () => {} };
});
vi.mock("@/lib/authServer", () => ({
  callerUserId: async () => "audit-user-1",
}));
vi.mock("@/lib/pintDrops", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/pintDrops")>();
  return { ...actual, isLimited: async () => admissionState.limited };
});
vi.mock("@/lib/socialOAuth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/socialOAuth")>();
  return {
    ...actual,
    createSocialOAuthStart: createSocialOAuthStartMock,
    socialProviderAvailability: () => {
      const base = actual.socialProviderAvailability();
      return {
        ...base,
        x: { ...base.x, oauth_identity: true },
      };
    },
  };
});

import { GET as versionGet } from "@/app/api/version/route";
import { POST as socialConnectPost } from "@/app/api/social-connections/[provider]/route";
import { PRODUCTION_SERVER_URL, nativeServerUrl } from "../capacitor.config";
import { supabaseCspOrigins } from "@/lib/supabaseCsp";
import { serverEnvRefusalResponse } from "@/lib/serverEnv";
import { securityProxy } from "../proxy";
import { NextRequest } from "next/server";

describe("public JSON admission", () => {
  afterEach(() => { admissionState.limited = false; });
  const routes = [
    ["wanted", () => import("@/app/api/wanted/route")],
    ["cheap-pint-ping", () => import("@/app/api/cheap-pint-ping/route")],
    ["step-out-nudge", () => import("@/app/api/step-out-nudge/route")],
    ["visit-reports", () => import("@/app/api/visit-reports/route")],
    ["operator-proposals", () => import("@/app/api/operator-proposals/route")],
    ["venue-operators/claim", () => import("@/app/api/venue-operators/claim/route")],
    ["diary", () => import("@/app/api/diary/route")],
    ["weather-recommendations", () => import("@/app/api/weather-recommendations/route")],
    ["auth/session", () => import("@/app/api/auth/session/route")],
  ] as const;
  it.each(routes)("limits %s before reading the body", async (path, load) => {
    const { POST } = await load();
    admissionState.limited = true;
    const request = new Request(`http://localhost/api/${path}`, { method: "POST", body: "{" });
    expect((await POST(request)).status).toBe(429);
    expect(request.bodyUsed).toBe(false);
  });
  it.each(routes)("rejects an oversized %s body", async (path, load) => {
    const { POST } = await load();
    const request = new Request(`http://localhost/api/${path}`, { method: "POST", body: JSON.stringify({ value: "x".repeat(65536) }) });
    expect((await POST(request)).status).toBe(413);
  });
});

describe("security audit F-01 — Capacitor server.url prefix", () => {
  it("ends production server.url with a slash so look-alike hosts are not in-app navigation", () => {
    expect(PRODUCTION_SERVER_URL).toBe("https://pubmaxxing.com/");
    const serverUrl = nativeServerUrl({});
    expect("https://pubmaxxing.com.evil.example/".startsWith(serverUrl)).toBe(false);
    expect("https://pubmaxxing.com@evil.example/".startsWith(serverUrl)).toBe(false);
    expect("https://pubmaxxing.com/tonight".startsWith(serverUrl)).toBe(true);
  });
});

describe("security audit F-02 — Supabase CSP pinning", () => {
  it("derives exact https and wss origins from NEXT_PUBLIC_SUPABASE_URL", () => {
    expect(
      supabaseCspOrigins({ NEXT_PUBLIC_SUPABASE_URL: "https://abc123.supabase.co" }),
    ).toEqual({
      https: "https://abc123.supabase.co",
      wss: "wss://abc123.supabase.co",
    });
    expect(supabaseCspOrigins({})).toBeNull();
  });

  it("does not emit a wildcard supabase.co allowance in proxy CSP", () => {
    vi.stubEnv("NODE_ENV", "production");
    const request = new NextRequest("https://pubmaxxing.com/map");
    const response = securityProxy(request);
    const csp = response.headers.get("content-security-policy") ?? "";
    expect(csp).not.toContain("https://*.supabase.co");
    expect(csp).not.toContain("wss://*.supabase.co");
    vi.unstubAllEnvs();
  });
});

describe("security audit F-05 — /api/version reconnaissance", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    delete process.env.CRON_SECRET;
    delete process.env.PUBMAX_BUILD_COMMIT_SHA;
    delete process.env.PUBMAX_BUILD_COMMIT_SHA_SOURCE;
    delete process.env.PUBMAX_BUILD_TIME;
  });

  it("returns public identity and protects operational metadata from anonymous callers", async () => {
    process.env.CRON_SECRET = "cron-test-secret";
    process.env.PUBMAX_BUILD_COMMIT_SHA = "abc";
    const response = versionGet(new Request("http://localhost/api/version"));
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body).toHaveProperty("deploymentId");
    expect(body.gitCommitSha).toBeNull();
    expect(body).not.toHaveProperty("gitCommitShaSource");
    expect(body).not.toHaveProperty("builtAt");
  });

  it("returns build metadata when cron credential matches", async () => {
    process.env.CRON_SECRET = "cron-test-secret";
    process.env.PUBMAX_BUILD_COMMIT_SHA = "182aa88212fc58cd2d146a5c3a4a91efe4c6a1fb";
    process.env.PUBMAX_BUILD_COMMIT_SHA_SOURCE = "working-tree";
    process.env.PUBMAX_BUILD_TIME = "2026-09-05T07:30:00.000Z";

    const response = versionGet(
      new Request("http://localhost/api/version", {
        headers: { authorization: "Bearer cron-test-secret" },
      }),
    );
    const body = await response.json();
    expect(body.gitCommitSha).toBe("182aa88212fc58cd2d146a5c3a4a91efe4c6a1fb");
  });
});

describe("security audit F-06 — keys.env gitignore", () => {
  it("ignores keys.env and arbitrary *.env files", () => {
    const root = process.cwd();
    for (const path of ["keys.env", "data/keys.env", "secrets/prod.env"]) {
      const out = execSync(`git check-ignore -v ${path}`, {
        cwd: root,
        encoding: "utf8",
      }).trim();
      expect(out, path).toContain(path);
    }
  });
});

describe("security audit F-10 — misconfigured production API envelope", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    delete process.env.ADMIN_TOKEN;
    delete process.env.VERCEL_ENV;
    delete process.env.NEXT_PHASE;
    delete process.env.PUBMAX_E2E_KEYLESS;
  });

  it("answers STORE_UNAVAILABLE instead of leaving import-time FATAL bare", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL_ENV", "production");
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    const refused = serverEnvRefusalResponse();
    expect(refused).not.toBeNull();
    expect(refused?.status).toBe(503);
  });

  it("returns the house envelope from proxy for /api when storage is refused", async () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL_ENV", "production");
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;

    const response = securityProxy(
      new NextRequest("https://pubmaxxing.com/api/admin/comments"),
    );
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body).toMatchObject({ code: "STORE_UNAVAILABLE", retryable: true });
    expect(response.headers.get("cache-control")).toContain("no-store");
  });

  it("refuses deployment-host API requests while preserving cron and Pal webhook entry", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL_ENV", "production");
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    expect(securityProxy(new NextRequest("https://preview.vercel.app/api/ratings")).status).toBe(503);
    expect(securityProxy(new NextRequest("https://preview.vercel.app/api/cron/refresh-weather")).status).toBe(200);
    expect(securityProxy(new NextRequest("https://preview.vercel.app/api/pub-pal/tools/search_venues")).status).toBe(200);
  });
});

describe("security audit F-09 — social OAuth errors", () => {
  afterEach(() => {
    createSocialOAuthStartMock.mockReset();
  });

  it("returns the house envelope when OAuth start throws", async () => {
    const secretDetail = "upstream-oauth-secret-detail-9f3a";
    createSocialOAuthStartMock.mockRejectedValue(new Error(secretDetail));

    const response = await socialConnectPost(
      new Request("http://localhost/api/social-connections/x", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mode: "oauth" }),
      }),
      { params: Promise.resolve({ provider: "x" }) },
    );

    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body).toEqual({
      error: "OAuth is unavailable.",
      code: "SOCIAL_PROVIDER_UNAVAILABLE",
      retryable: true,
    });
    const raw = JSON.stringify(body);
    expect(raw).not.toContain(secretDetail);
  });
});
