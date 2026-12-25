import { describe, expect, it } from "vitest";

import {
  assertE2ELoginSafe,
} from "@/lib/e2eReviewAuth";

describe("E2E login safety policy", () => {
  it("rejects the flag on a deployed production process", () => {
    expect(() =>
      assertE2ELoginSafe({
        PUBMAX_E2E_LOGIN: "1",
        NODE_ENV: "production",
        VERCEL_ENV: "production",
      }),
    ).toThrow(/PUBMAX_E2E_LOGIN.*production/i);
  });

  it("rejects production-style processes without an explicit local marker", () => {
    expect(() =>
      assertE2ELoginSafe({
        PUBMAX_E2E_LOGIN: "1",
        NODE_ENV: "production",
      }),
    ).toThrow(/VERCEL_ENV=development/i);
  });
});
