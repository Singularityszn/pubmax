import { afterEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/version/route";
import {
  deployStampBuildEnv,
} from "@/lib/buildInfo.mjs";
import { fetchCurrentDeploymentId } from "@/lib/deploymentSkewRecovery";

const STAMP_KEYS = [
  "PUBMAX_BUILD_COMMIT_SHA",
  "PUBMAX_BUILD_COMMIT_SHA_SOURCE",
  "PUBMAX_BUILD_TIME",
] as const;

const ORIGINAL = Object.fromEntries(
  STAMP_KEYS.map((key) => [key, process.env[key]]),
) as Record<(typeof STAMP_KEYS)[number], string | undefined>;

afterEach(() => {
  vi.unstubAllEnvs();
  for (const key of STAMP_KEYS) {
    if (ORIGINAL[key] === undefined) delete process.env[key];
    else process.env[key] = ORIGINAL[key];
  }
});

const SHA = "182aa88212fc58cd2d146a5c3a4a91efe4c6a1fb";

describe("build commit resolver", () => {
  // The upload is the working tree, so over a dirty tree the commit names code
  // that was not sent. A marker naming the wrong commit is worse than none.
  it("stamps nothing for a deploy from a dirty tree", () => {
    expect(deployStampBuildEnv({ headSha: SHA, dirty: true })).toEqual({});
    expect(deployStampBuildEnv({ headSha: null, dirty: false })).toEqual({});
    expect(deployStampBuildEnv({ headSha: `${SHA}\n`, dirty: false })).toEqual({
      PUBMAX_BUILD_COMMIT_SHA: SHA,
    });
  });
});

describe("deployment version route", () => {
  const cronVersionRequest = (secret = "version-route-test-secret") =>
    new Request("http://localhost/api/version", {
      headers: { authorization: `Bearer ${secret}` },
    });

  afterEach(() => {
    delete process.env.CRON_SECRET;
  });

  it("prevents the marker from being cached", async () => {
    process.env.CRON_SECRET = "version-route-test-secret";
    const response = GET(cronVersionRequest());
    const body = await response.json();

    expect(body).toHaveProperty("deploymentId");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("cdn-cache-control")).toBe("no-store");
    expect(response.headers.get("vercel-cdn-cache-control")).toBe("no-store");
  });

  // Stale tabs call this route with no credential and compare deploymentId.
  // The commit is public. Its source and build time require the cron credential.
  it("gives the stale-tab reload a non-empty deployment id when Vercel set one", async () => {
    const deploymentKeys = [
      "NEXT_DEPLOYMENT_ID",
      "VERCEL_DEPLOYMENT_ID",
      "NEXT_PUBLIC_SW_VERSION",
    ] as const;
    const prior = Object.fromEntries(
      deploymentKeys.map((key) => [key, process.env[key]]),
    ) as Record<(typeof deploymentKeys)[number], string | undefined>;

    try {
      for (const key of deploymentKeys) delete process.env[key];
      process.env.VERCEL_DEPLOYMENT_ID = "dpl_public_skew";
      process.env.CRON_SECRET = "version-route-test-secret";
      process.env.PUBMAX_BUILD_COMMIT_SHA = SHA;
      process.env.PUBMAX_BUILD_COMMIT_SHA_SOURCE = "working-tree";
      process.env.PUBMAX_BUILD_TIME = "2026-09-05T07:30:00.000Z";

      const seen = await fetchCurrentDeploymentId(async () => GET(new Request("http://localhost/api/version")));
      const body = await GET(new Request("http://localhost/api/version")).json();

      expect(seen).toBe("dpl_public_skew");
      expect(body.deploymentId).toBe("dpl_public_skew");
      expect(body.deploymentId.length).toBeGreaterThan(0);
      expect(body.gitCommitSha).toBe(SHA);
      expect(body).not.toHaveProperty("gitCommitShaSource");
      expect(body).not.toHaveProperty("builtAt");
    } finally {
      for (const key of deploymentKeys) {
        if (prior[key] === undefined) delete process.env[key];
        else process.env[key] = prior[key];
      }
    }
  });
});
