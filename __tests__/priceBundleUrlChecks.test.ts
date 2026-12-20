import { afterEach, expect, it, vi } from "vitest";

import * as policy from "@/lib/harvest/sourcePolicy";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { addListingSiteRows, addSiteHarvestRows } from "../scripts/build_uk_price_bundle.mjs";

afterEach(() => vi.restoreAllMocks());

const price = {
  venueId: "venue-sample", venueName: "The Anchor", name: "The Anchor",
  servingSize: "Pint", drinkLabel: "Guinness", category: "beer",
  priceGbp: 4.5, observedAt: "2026-11-14T12:00:00Z",
};

const options = () => {
  const rows: UkPriceBundleRow[] = [];
  const report = { droppedOtherBranch: 0, droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0 };
  return { owners: new Map<string, string>(), servedRefs: new Set<string>(), report, rows,
    push: (row: UkPriceBundleRow) => rows.push(row) };
};

it("checks one menu URL once per build and still counts each refused drink", () => {
  const verify = vi.spyOn(policy, "isHarvestableDrinkUpdateUrl");
  const allowed = { ...price, host: "example.org", sourceUrl: "https://example.org/drinks" };
  const refused = { ...price, sourceUrl: "https://localhost/menu" };
  const run = options();
  addSiteHarvestRows([allowed, refused, { ...allowed, drinkLabel: "Carling" }, refused], run);
  expect(run.rows.map(row => row.drinkLabel)).toEqual(["Guinness", "Carling"]);
  expect(run.report.droppedRefusedHost).toBe(2);
  expect(verify).toHaveBeenCalledTimes(2);
  addSiteHarvestRows([allowed], options());
  expect(verify).toHaveBeenCalledTimes(3);
});

it("keeps the result for a listing page local to its publisher and pack", () => {
  const verify = vi.spyOn(policy, "isHarvestableDrinkUpdateUrl");
  const listing = { sourceId: "guinndex-uk", publisher: "Guinndex" };
  const row = { ...price, sourceUrl: "https://guinndex.co.uk/pub/the-anchor" };
  const run = options();
  addListingSiteRows([
    { listing, rows: [row, { ...row, venueId: "venue-another" }] },
    { listing: { sourceId: "pubwatch-uk", publisher: "PubWatch UK" }, rows: [row] },
    { listing, rows: [row] },
  ], run);
  expect(run.rows.map(r => r.venueId)).toEqual(["venue-sample", "venue-another", "venue-sample"]);
  expect(run.report.droppedRefusedHost).toBe(1);
  expect(verify).toHaveBeenCalledTimes(2);
});
