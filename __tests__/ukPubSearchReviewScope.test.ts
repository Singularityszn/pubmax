import { describe, expect, it } from "vitest";
import { summarizeReviewScope } from "../scripts/check_review_scope.mjs";

describe("UK pub search index review", () => {
  const index = "data/generated/uk_pub_search.json";

  it("recognises the pub identity rules that the generator applies to its rows", () => {
    const report = summarizeReviewScope(["scripts/lib/ukBaseOsmTwins.mjs", index]);
    expect(report.ok).toBe(true);
    expect(report.categories.regenerated).toContain(index);
  });

  it.each([[], ["scripts/lib/ukBasePriceOwners.mjs"], ["scripts/lib/ukBaseOsmTwins.d.mts"]])(
    "rejects the index without an input change (case %#)",
    (...inputs) => {
      expect(summarizeReviewScope([...inputs, index]).forbidden).toEqual([
        { category: "generated", path: index },
      ]);
    },
  );
});
