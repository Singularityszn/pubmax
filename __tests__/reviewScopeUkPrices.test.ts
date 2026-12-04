import { describe, expect, it } from "vitest";

import { summarizeReviewScope } from "../scripts/check_review_scope.mjs";

describe("review scope guard: UK price bundle", () => {
  it("permits city slim packs when the diff carries their UK price bundle", () => {
    const report = summarizeReviewScope([
      "public/data/uk_prices/rows.json",
      "public/data/cities/bath/venues_slim.json",
      "public/data/cities/bath/venues_slim.core.json",
      "public/data/cities/leeds/venues_slim.json",
      "public/data/cities/leeds/venues_slim.core.json",
    ]);
    expect(report.ok).toBe(true);
    expect(report.categoryCounts).toEqual({ other: 1, regenerated: 4 });
    expect(report.regeneratedLanes).toEqual(["city_venues_slim"]);
  });
});
