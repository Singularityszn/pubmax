import { afterEach, describe, expect, it, vi } from "vitest";

import { applyE2ERateLimitAllowance } from "@/lib/e2eRateLimitAllowance";

describe("applyE2ERateLimitAllowance", () => {
  const original = process.env.PUBMAX_E2E_RATE_LIMIT_MAX;

  afterEach(() => {
    vi.unstubAllEnvs();
    if (original === undefined) delete process.env.PUBMAX_E2E_RATE_LIMIT_MAX;
    else process.env.PUBMAX_E2E_RATE_LIMIT_MAX = original;
  });

  it("does not raise the budget in production even when the override is set", () => {
    vi.stubEnv("NODE_ENV", "production");
    process.env.PUBMAX_E2E_RATE_LIMIT_MAX = "10000";
    expect(applyE2ERateLimitAllowance(8)).toBe(8);
  });

  it("ignores junk so a mistyped env cannot open the limiter", () => {
    process.env.PUBMAX_E2E_RATE_LIMIT_MAX = "nope";
    expect(applyE2ERateLimitAllowance(8)).toBe(8);
    process.env.PUBMAX_E2E_RATE_LIMIT_MAX = "-1";
    expect(applyE2ERateLimitAllowance(8)).toBe(8);
    process.env.PUBMAX_E2E_RATE_LIMIT_MAX = "0";
    expect(applyE2ERateLimitAllowance(8)).toBe(8);
  });
});
