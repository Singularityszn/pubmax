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
  expect(new Set(menu.map((row) => row.venueId)).size).toBe(29);
  expect(menu.every(isListedMenuRow)).toBe(true);
  expect(authoritativeBundleRows(menu)).toEqual([]);
  expect(menu.some(isRecordedPintPrice)).toBe(false);
  expect(currentBaseListedPint(menu)).toBeNull();
  for (const category of new Set(menu.map((row) => row.category))) {
    expect(runtimeBundlePricesForCategory(menu, category).listed).toBeNull();
  }
  expect(menu.filter((row) => row.servingSize === "Pint (assumed)")).toHaveLength(38);
  expect(menu.map((row) => row.drinkLabel)).toEqual(raw.map((row) => row.drinkLabel));
});

it("separates Enso Lounge glasses and bottles and flags its six inferred pints", () => {
  const menu = menuRows().filter((row) => row.venueId === "venue-osm-w270438730");
  expect(menu).toHaveLength(40);
  const prices = (label: string) => menu.filter((row) => row.drinkLabel === label)
    .map((row) => [row.servingSize, row.priceGbp]);
  expect(prices("Prosecco")).toEqual([["Bottle", 25], ["Glass", 6]]);
  expect(prices("White wine")).toEqual([["Bottle", 20], ["Glass", 5.5]]);
  expect(prices("Tea (pot)")).toEqual([["Pot", 3]]);
  const beer = menu.filter((row) => row.category === "beer");
  expect(beer).toHaveLength(6);
  expect(beer.every((row) => row.servingSize === "Pint (assumed)" && row.menuOnly)).toBe(true);
  expect(currentBaseListedPint(menu)).toBeNull();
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
    const options = menu.filter((item) => item.drinkLabel?.toLowerCase().startsWith(prefix.toLowerCase())
      && item.servingSize === size);
    expect(options.map((row) => row.drinkLabel).sort()).toEqual(choices.map((name) => prefix + " " + name).sort());
    expect(options.every((row) => row.priceGbp === price && row.menuOnly)).toBe(true);
  }
});

it("keeps the alcohol-free bellini distinct from the Prosecco choice", () => {
  const choices = menuRows().filter((item) => item.drinkLabel?.startsWith("passion fruit bellini"));
  expect(choices.map((item) => [item.drinkLabel, item.category, item.priceGbp])).toEqual([
    ["passion fruit bellini", "cocktail", 9],
    ["passion fruit bellini (Noughty 0% blanc de blancs)", "alcohol-free", 9],
  ]);
});

it("keeps menu-section bottles distinct from priced glasses and shared cocktails", () => {
  const all = menuRows();
  const white = all.filter((row) => row.venueId === "venue-osm-w670350867" && row.restaurantSection === "White wine");
  expect(white.find((row) => row.drinkLabel?.startsWith("Zagare"))).toMatchObject({
    priceGbp: 30, servingSize: "Bottle",
  });
  expect(white.filter((row) => row.drinkLabel?.startsWith("Vilacetinho"))
    .map((row) => [row.priceGbp, row.servingSize])).toEqual([[6, "125ml"], [33, "Bottle"]]);
  expect(white.some((row) => row.servingSize === "Not stated")).toBe(false);
  const bottles = all.filter((row) => row.venueId === "venue-osm-n6113971524" &&
    row.category === "wine" && row.servingSize === "Bottle");
  expect(bottles.filter((row) => row.restaurantTerms?.includes("The bottle volume is not printed."))).toHaveLength(81);
  for (const row of all) {
    if (row.servingSize === "Not stated") continue;
    expect(row.restaurantTerms ?? "").not.toMatch(/no serving size|no measure given/i);
  }
  const signatures = all.filter((row) => row.venueId === "venue-osm-n14184550457" && row.priceGbp === 14);
  expect(signatures.map((row) => row.drinkLabel).sort())
    .toEqual(["Lychee & Rose Martini", "Madame Vy Spritz", "Vietnamese Colada"]);
  expect(signatures.every((row) => row.restaurantTerms?.includes("Two signature cocktails cost £24"))).toBe(true);
});

it("confines the festive prices to their menu with no implied opening dates", () => {
  const festive = menuRows().filter((r) => /^(Christmas|Festive)/.test(r.restaurantSection ?? ""));
  expect(festive).toHaveLength(7);
  expect(festive.every((r) => r.menuOnly && r.restaurantTerms?.includes("dates are not printed"))).toBe(true);
  const glasses = festive.filter((row) => row.venueId === "venue-osm-n12236417801");
  expect(glasses.map((row) => row.priceGbp).sort((a, b) => a - b)).toEqual([14.5, 16.5, 22]);
  expect(glasses.every((r) => r.servingSize === "Glass" && r.restaurantSection?.includes("1pm to 4pm"))).toBe(true);
});

it("keeps the magnum sections and joins a wine name that wraps onto the priced line", () => {
  const park = menuRows().filter((row) => row.venueId === "venue-osm-n12786260255");
  const magnums = park.filter((row) => row.servingSize === "1.5L Magnum");
  const prices = (section: string) => magnums.filter((r) => r.restaurantSection === section)
    .map((r) => r.priceGbp).sort((a, b) => a - b);
  expect(prices("White wine magnums")).toEqual([180, 450]);
  expect(prices("Red wine magnums")).toEqual([250, 275, 310]);
  const line = park.find((r) => r.drinkLabel?.startsWith("Le Bon Climat ‘Second Coming’"));
  expect(line?.drinkLabel).toContain("Clendenen Family Vineyards, Santa Barbara, California, 2017");
  expect(line).toMatchObject({ priceGbp: 135, servingSize: "750ml", menuOnly: true });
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
