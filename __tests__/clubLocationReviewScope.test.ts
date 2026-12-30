import { expect, test } from "vitest";
import { summarizeReviewScope } from "../scripts/check_review_scope.mjs";

test("the UK search index needs its own generator or an exact name input", () => {
  const search = "data/generated/uk_pub_search.json";
  for (const source of ["scripts/lib/reviewedOsmNames.mjs", "data/osm/uk/uk_osm_unnamed_pubs.json"]) {
    const report = summarizeReviewScope([source, search]);
    expect(report.ok).toBe(true);
    expect(report.regeneratedLanes).toContain("uk_pub_search");
    expect(summarizeReviewScope([source, "public/data/venues_slim.json"]).ok).toBe(false);
  }
  expect(summarizeReviewScope([search]).ok).toBe(false);
  expect(summarizeReviewScope(["data/osm/uk/README.md", search]).ok).toBe(false);
});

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

test("a UK price bundle can update base map pints only with its exact row file", () => {
  const cell = "public/data/uk_base/packs/abc/52.00_-1.00.json";
  const rows = "public/data/uk_prices/rows.json";
  expect(summarizeReviewScope([rows, cell])).toMatchObject({ ok: true, regeneratedLanes: ["uk_base"] });
  expect(summarizeReviewScope(["public/data/uk_prices/rows.json.bak", cell]).ok).toBe(false);
  expect(summarizeReviewScope(["public/data/uk_prices/listed_coverage.json", cell]).ok).toBe(false);
  expect(summarizeReviewScope([rows, "types/database.ts"]).ok).toBe(false);
});
