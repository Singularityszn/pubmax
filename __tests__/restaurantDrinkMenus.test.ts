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

it("shows each named cocktail and keeps the separate Aperitivo hours with its prices", () => {
  const shed = menuRows().filter((row) => row.venueId === "venue-osm-n12236417801");
  const cocktails = shed.filter((row) => row.restaurantSection === "Cocktails");
  expect(cocktails.map((row) => row.drinkLabel).sort()).toEqual([
    "Select Spritz", "Silly Midwicket No.3", "Spicy Paloma", "The Ashes", "The Elders Hugo Spritz",
    "The Featherbed", "The Nightwatchman", "The Potting Shed Negroni",
  ]);
  expect(cocktails.every((row) => row.priceGbp === 15 && row.menuOnly)).toBe(true);
  const deals = shed.filter((row) => row.restaurantSection?.startsWith("Aperitivo"));
  expect(deals).toHaveLength(5);
  for (const deal of deals) {
    expect(deal.restaurantSection).toContain("5pm to 8pm daily");
    expect(deal.restaurantTerms).toContain("complimentary bar snacks");
    expect(deal.menuOnly).toBe(true);
  }
});

it("keeps named flavours and varieties at a shared price with their printed measures", () => {
  const menu = menuRows().filter((row) => row.venueId === "venue-osm-n13609518583");
  for (const [prefix, choices, size, price] of [
    ["J2O", ["Orange & Passion fruit", "Apple & Raspberry", "Apple & Mango"], "275ml", 3.75],
    ["Kopparberg", ["Strawberry & Lime", "Mixed Fruit"], "Bottle", 6.2],
    ["Martini", ["Extra Dry", "Bianco", "Rosso"], "25ml", 5.25],
  ] as const) {
    const options = menu.filter((item) => item.drinkLabel.toLowerCase().startsWith(prefix.toLowerCase())
      && item.servingSize === size);
    expect(options.map((row) => row.drinkLabel).sort()).toEqual(choices.map((name) => prefix + " " + name).sort());
    expect(options.every((row) => row.priceGbp === price && row.menuOnly)).toBe(true);
  }
});

it("keeps the alcohol-free bellini distinct from the Prosecco choice", () => {
  const choices = menuRows().filter((item) => item.drinkLabel.startsWith("passion fruit bellini"));
  expect(choices.map((item) => [item.drinkLabel, item.category, item.priceGbp])).toEqual([
    ["passion fruit bellini", "cocktail", 9],
    ["passion fruit bellini (Noughty 0% blanc de blancs)", "alcohol-free", 9],
  ]);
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
