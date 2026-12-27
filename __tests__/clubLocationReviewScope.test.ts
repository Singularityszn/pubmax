import { expect, test } from "vitest";
import { summarizeReviewScope } from "../scripts/check_review_scope.mjs";

test("a reviewed club location can rebuild its UK map but cannot restamp unrelated venues", () => {
  const cell = "public/data/uk_base/packs/abc/53.25_-2.25.json";
  const club = "lib/ukBaseClubs.ts";
  const report = summarizeReviewScope([club, cell]);

  expect(report.ok).toBe(true);
  expect(report.regeneratedLanes).toEqual(["uk_base"]);
  expect(report.reviewFileCount).toBe(1);
  expect(summarizeReviewScope([cell]).ok).toBe(false);
  expect(summarizeReviewScope(["lib/northernClubOffers.ts", cell]).ok).toBe(false);
  expect(summarizeReviewScope([club, "public/data/venues_slim.json"]).ok).toBe(false);
  expect(summarizeReviewScope([club, "public/data/cities/leeds/venues_slim.json"]).ok).toBe(false);
});
