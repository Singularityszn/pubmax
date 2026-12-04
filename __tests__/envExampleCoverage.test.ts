import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, it, expect } from "vitest";
import { defined } from "@/__tests__/helpers/defined";

const PLATFORM_OWNED: Record<string, string> = {
  // Set by the Node runtime and by the test runners.
  NODE_ENV: "Node runtime / test runner",
  VITEST: "vitest",
  VITEST_WORKER_ID: "vitest",
  // Set by Next.js itself during build and at runtime.
  NEXT_PHASE: "Next.js build phase marker",
  NEXT_RUNTIME: "Next.js runtime target (nodejs / edge / client)",
  NEXT_DEPLOYMENT_ID: "Next.js deployment marker",
  NEXT_DIST_DIR: "Next.js build directory (npm scripts pass it)",
  NEXT_PUBLIC_MAPLIBRE_VERSION: "next.config.mjs env, from the installed maplibre-gl package",
  // Set by the Vercel platform on a deployment.
  VERCEL: "Vercel platform",
  VERCEL_ENV: "Vercel platform",
  VERCEL_URL: "Vercel platform deployment hostname",
  VERCEL_BRANCH_URL: "Vercel platform branch hostname",
  VERCEL_DEPLOYMENT_ID: "Vercel platform",
  // Injected by next.config.mjs from lib/buildInfo.mjs at build time.
  PUBMAX_BUILD_COMMIT_SHA: "next.config.mjs env, from lib/buildInfo.mjs",
  PUBMAX_BUILD_COMMIT_SHA_SOURCE: "next.config.mjs env, from lib/buildInfo.mjs",
  PUBMAX_BUILD_TIME: "next.config.mjs env, from lib/buildInfo.mjs",
  // Injected by next.config.mjs from lib/analyticsAttribution.mjs at build time.
  PUBMAX_ANALYTICS_ENVIRONMENT: "next.config.mjs env, from lib/analyticsAttribution.mjs",
  // Set by the Playwright harness (playwright.config.ts webServer.env).
  PUBMAX_E2E_SOCIAL_FIXTURE: "playwright.config.ts webServer.env",
  PUBMAX_E2E_SOCIAL_PROFILE_DIR: "playwright.config.ts webServer.env",
  PW_NEXT_DIST_DIR: "playwright.config.ts",
  PW_SCREENSHOTS: "playwright.config.ts (screenshot runs)",
  NEXT_PUBLIC_POSTHOG_E2E_ALLOW_BOT: "playwright.config.ts webServer.env",
  PUBMAX_E2E_RATE_LIMIT_MAX:
    "playwright.config.ts webServer.env (test-only limiter allowance)",
  // Test seam: redirects the generated venue-detail read at a fixture tree.
  PUBMAX_VENUE_DETAIL_DIR: "test seam (lib/venueDetailArtifact.server.ts)",
};

function documentedNames(): Set<string> {
  const source = readFileSync(join(process.cwd(), ".env.example"), "utf8");
  const names = new Set<string>();
  for (const line of source.split("\n")) {
    const match = /^([A-Z0-9_]+)=/.exec(line.trim());
    if (match) names.add(defined(match[1]));
  }
  return names;
}

describe("environment configuration declarations", () => {
  it("names the four readers the audit found missing", () => {
    const documented = documentedNames();
    for (const name of [
      "CRON_SECRET",
      "ORS_API_KEY",
      "ORS_DAILY_BUDGET",
      "PLAN_INVITE_TOKEN_SALT",
    ]) {
      expect(documented.has(name)).toBe(true);
    }
  });

  it("each documented variable's comment names its reader", () => {
    const source = readFileSync(join(process.cwd(), ".env.example"), "utf8");
    expect(source).toMatch(/lib\/cronAuth\.ts[\s\S]*?\nCRON_SECRET=/);
    expect(source).toMatch(/lib\/walkRouteProvider\.ts[\s\S]*?\nORS_API_KEY=/);
    expect(source).toMatch(/lib\/walkRouteBudget\.ts[\s\S]*?\nORS_DAILY_BUDGET=/);
    expect(source).toMatch(
      /lib\/planCollaborationStore\.ts[\s\S]*?\nPLAN_INVITE_TOKEN_SALT=/,
    );
  });

  it("keeps platform-owned names separate from operator settings", () => {
    const documented = documentedNames();
    const overlap = Object.keys(PLATFORM_OWNED).filter((name) => documented.has(name));
    expect(overlap).toEqual([]);
  });

  it("identifies the owner of each platform setting", () => {
    for (const [name, owner] of Object.entries(PLATFORM_OWNED)) {
      expect(name).toMatch(/^[A-Z][A-Z0-9_]*$/);
      expect(owner.trim().length).toBeGreaterThan(0);
    }
  });
});
