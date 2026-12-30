import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

import { loadLondonRestaurants } from "@/lib/londonRestaurants";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import { isRecordedPintPrice } from "@/lib/beerPintServing";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { authoritativeBundleRows, isListedMenuRow, parseUkPriceBundleRows,
  ukPriceBundleCollectKey, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { packUkPriceBundleRows } from "@/lib/ukPriceBundleStorage";
import { parseSiteHarvestLedgerText, REGION_HARVEST_FILES } from "@/lib/siteHarvestLedgerCore";
import { addSiteHarvestRows } from "../scripts/build_uk_price_bundle.mjs";

const file = "london_restaurant_menus_2026_12.jsonl";
const raw = parseSiteHarvestLedgerText(readFileSync("data/uk_prices/" + file, "utf8"));

function menuRows() {
  const held: UkPriceBundleRow[] = [];
  addSiteHarvestRows(raw, { owners: new Map(), servedRefs: new Set(),
    report: { droppedRefusedHost: 0, droppedOtherBranch: 0, droppedUnresolvedVenue: 0 },
    push: (row: UkPriceBundleRow) => held.push(row) });
  return parseUkPriceBundleRows(packUkPriceBundleRows(held));
}

it("keeps each reviewed menu on a restaurant in the active London pack", async () => {
  const active = await loadLondonRestaurants(async (input) => new Response(readFileSync("public" + input, "utf8")));
  const places = new Map(active.map((place) => [place.id, place]));
  const mismatches = raw.filter((row) => {
    const pin = places.get(row.venueId ?? "");
    return !pin || pin.name !== row.name || pin.kind !== "restaurant" || "priceGbp" in pin;
  });
  expect(mismatches).toEqual([]);
});

it("shows a reviewed restaurant menu without turning any of its drinks into a pub comparison", () => {
  const menu = menuRows();
  expect(menu).toHaveLength(raw.length);
  expect(REGION_HARVEST_FILES).toContain(file);
  expect(new Set(menu.map(ukPriceBundleCollectKey)).size).toBe(raw.length);
  expect(new Set(menu.map((row) => row.venueId)).size).toBe(28);
  expect(menu.every(isListedMenuRow)).toBe(true);
  expect(authoritativeBundleRows(menu)).toEqual([]);
  expect(menu.some(isRecordedPintPrice)).toBe(false);
  expect(currentBaseListedPint(menu)).toBeNull();
  for (const category of new Set(menu.map((row) => row.category))) {
    expect(runtimeBundlePricesForCategory(menu, category).listed).toBeNull();
  }
  expect(menu.filter((row) => row.servingSize === "Pint (assumed)")).toHaveLength(32);
  expect(menu.map((row) => row.drinkLabel)).toEqual(raw.map((row) => row.drinkLabel));
});

it("cannot promote an OSM restaurant to a priced pub by losing its menu flag", () => {
  const row = menuRows().find((r) => r.category === "beer" && r.servingSize === "Pint")!;
  expect(row).toBeDefined();
  for (const invalid of [
    { venueId: "venue-uk-w217876210" }, { menuOnly: undefined }, { priceColumn: 1 },
    { standing: "confirmed" }, { lane: "listing-site" }, { sourceUrl: "https://other.example/menu" },
    { restaurantSection: "" }, { restaurantTerms: "\n" }, { servingSize: "" },
  ]) expect(parseUkPriceBundleRows([{ ...row, ...invalid }])).toEqual([]);
});
