
import { describe, expect, it } from "vitest";

import {
  SEED_BOROUGH_CAMPAIGN,
  boroughCoverageStatusCopy,
  boroughCoverageSummary,
} from "@/lib/boroughCoverageStatus";

describe("boroughCoverageSummary", () => {
  // The counts are real and per-borough. On 30 August 2026 they were also all
  // zero, so the page printed "needs 20 more pints this month"
  // five times over. Five identical sentences carry one fact, not five.
  const row = (over: Partial<Parameters<typeof boroughCoverageStatusCopy>[0]> = {}) => ({
    slug: "westminster",
    name: "Soho / Westminster",
    mapQuery: "Soho",
    corroboratedPintCount: 0,
    status: "ready" as const,
    ...over,
  });

  const allZero = SEED_BOROUGH_CAMPAIGN.map((borough) => row({ ...borough }));

  it("names the shared read failure rather than a shared zero", () => {
    const degraded = allZero.map((borough) => ({ ...borough, status: "degraded" as const }));
    expect(boroughCoverageSummary(degraded)).toEqual({
      kind: "shared",
      line: "We could not count pints just now.",
    });
  });
});
