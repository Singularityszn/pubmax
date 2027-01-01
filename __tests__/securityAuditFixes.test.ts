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

import { POST as socialConnectPost } from "@/app/api/social-connections/[provider]/route";
import { PRODUCTION_SERVER_URL, nativeServerUrl } from "../capacitor.config";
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
      error: "You can't connect that account right now. Try again.",
      code: "SOCIAL_PROVIDER_UNAVAILABLE",
      retryable: true,
    });
    const raw = JSON.stringify(body);
    expect(raw).not.toContain(secretDetail);
  });
});
