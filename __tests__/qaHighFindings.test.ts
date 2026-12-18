// @vitest-environment jsdom

import { describe, expect, it, vi, afterEach } from "vitest";

import {
  clerkCspSources,
  clerkDevelopmentKeyBlockedInProduction,
  isClerkConfigured,
  isClerkDevelopmentPublishableKey,
} from "@/lib/clerkIdentity";
import { cdnDocumentContentSecurityPolicy } from "@/lib/contentSecurityPolicy.mjs";
import { requestMobileSheetDismiss } from "@/lib/mobileShell";

const PUBLISHABLE_KEY = "pk_test_cmFyZS10cm91dC0yOS5jbGVyay5hY2NvdW50cy5kZXYk";
const DEV_FRONTEND_API = "https://rare-trout-29.clerk.accounts.dev";

describe("mobile sheet dismissal", () => {
  it("dispatches sheet dismissal synchronously to window listeners", () => {
    const dismiss = vi.fn();
    window.addEventListener("pubmax:mobile-sheet-dismiss", dismiss);
    try {
      requestMobileSheetDismiss(() => {});
      expect(dismiss).toHaveBeenCalledOnce();
      expect(dismiss.mock.calls[0]?.[0]).toBeInstanceOf(CustomEvent);
    } finally {
      window.removeEventListener("pubmax:mobile-sheet-dismiss", dismiss);
    }
  });
});

describe("Clerk development keys on production", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("recognises development publishable keys", () => {
    expect(isClerkDevelopmentPublishableKey(PUBLISHABLE_KEY)).toBe(true);
    expect(
      isClerkDevelopmentPublishableKey(
        `pk_live_${Buffer.from("clerk.pubmaxxing.com$").toString("base64")}`,
      ),
    ).toBe(false);
  });

  it("blocks development keys on production deploys only", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL_ENV", "production");
    expect(clerkDevelopmentKeyBlockedInProduction(PUBLISHABLE_KEY)).toBe(true);
    expect(isClerkConfigured(PUBLISHABLE_KEY)).toBe(false);

    vi.stubEnv("VERCEL_ENV", "preview");
    expect(clerkDevelopmentKeyBlockedInProduction(PUBLISHABLE_KEY)).toBe(false);
    expect(isClerkConfigured(PUBLISHABLE_KEY)).toBe(true);
  });

  it("keeps a blocked development key out of the response and CDN CSP", () => {
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("VERCEL_ENV", "production");
    const blocked = clerkCspSources(PUBLISHABLE_KEY);
    expect(blocked.script).toEqual([]);
    expect(blocked.connect).toEqual([]);
    expect(blocked.img).toEqual([]);
    expect(blocked.frame).toEqual([]);

    const productionPolicy = cdnDocumentContentSecurityPolicy({
      NODE_ENV: "production",
      VERCEL_ENV: "production",
      NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: PUBLISHABLE_KEY,
    });
    expect(productionPolicy).not.toContain(DEV_FRONTEND_API);
    expect(productionPolicy).not.toContain("img.clerk.com");

    vi.stubEnv("VERCEL_ENV", "preview");
    expect(clerkCspSources(PUBLISHABLE_KEY).script).toContain(DEV_FRONTEND_API);
    const previewPolicy = cdnDocumentContentSecurityPolicy({
      NODE_ENV: "production",
      VERCEL_ENV: "preview",
      NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: PUBLISHABLE_KEY,
    });
    expect(previewPolicy).toContain(DEV_FRONTEND_API);
  });
});
