import { expect, it } from "vitest";

import { parseUkBaseRestoreResponse } from "@/components/map/pubmap/useUkBaseStreaming";
import { isRecordedPintPrice } from "@/lib/beerPintServing";
import { bundleHuntPints } from "@/lib/cheapestHunt";
import { readCheapestPintPub } from "@/lib/harvest/cheapestPint";
import { iePriceRow } from "@/lib/iePriceRow";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { applySlimListingPrices } from "@/lib/slimListedPints";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import { parseUkBaseShard, ukBasePubsToGeoJSON } from "@/lib/ukBasePubs";
import { ukBaseListedPintsMatchShard } from "@/lib/ukBaseListedPrice.mjs";
import { type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import type { SlimVenue } from "@/lib/venuesSlim";

const item: UkPriceBundleRow = {
  venueId: "venue-1mgvg3y", name: "The Great Harry", category: "beer",
  priceGbp: 1.79, drinkLabel: "Ruddles County", servingSize: "Pint",
  standing: "listed", lane: "listing-site", publisher: "Cheapest Pint",
  sourceUrl: "https://www.cheapestpint.uk/pub/the-great-harry-(wetherspoon),-7-9-wellington-st,-london,-england-se18-6hl,-uk",
  observedAt: "2024-09-14", basis: null, sampleSize: null,
};

function hunt(row: UkPriceBundleRow) {
  return bundleHuntPints(new Map([[row.venueId, [row]]]), () => ({
    cityId: "london", placeName: "London", pubName: item.name, point: null,
    address: "7-9 Wellington Street, Woolwich, London SE18 6HL",
  }));
}

it.each(["Pint", "568 ml", "568ml"])("carries a stated %s below £2 through both maps and the cheapest results", (servingSize) => {
  const row = { ...item, servingSize };
  expect(currentBaseListedPint([row])?.priceGbp).toBe(1.79);
  expect(isRecordedPintPrice(row)).toBe(true);
  const pub = { id: row.venueId, kind: "pub" } as SlimVenue;
  applySlimListingPrices([pub], [row]);
  expect(pub).toMatchObject({ cheapestPrice: 1.79, cheapestPint: "Ruddles County", bundlePint: true });
  expect(hunt(row)).toMatchObject([{ priceGbp: 1.79, drinkLabel: "Ruddles County" }]);
});

it("never promotes an inferred measure, conflicting label, conditional offer or unsupported source below £2", () => {
  for (const change of [
    { servingSize: undefined }, { servingSize: "unknown" }, { servingSize: "Draught" },
    { servingSize: "Half pint" }, { servingSize: "1/3 pint" }, { servingSize: "330ml" },
    { drinkLabel: "Bud Light 330ml" }, { drinkLabel: "Guinness 0.0%" }, { drinkLabel: "Thatchers cider" },
    { drinkLabel: "Bud Light (student price)" }, { drinkLabel: "Bud Light until 6pm" },
    { drinkLabel: "Bud Light (with food)" }, { drinkLabel: "Lager after 8pm" },
    { drinkLabel: "Lager 5-7pm" }, { drinkLabel: "Lager 16:00–18:00" }, { drinkLabel: "Pint with burger" },
    { drinkLabel: "Monday special lager" }, { drinkLabel: "Carling (members only)" },
    { drinkLabel: "Bud Light happy hour" }, { drinkLabel: "Members only lager" },
    { drinkLabel: "Lager 2-for-1" }, { drinkLabel: "Lager (with any main course)" },
    { drinkLabel: "Lager (Mon-Fri)" }, { drinkLabel: "Lager (with voucher)" },
    { drinkLabel: "Bud Light (with the app)" }, { drinkLabel: "Lager via our app" },
    { drinkLabel: "Lager (50% off)" }, { drinkLabel: "Lager (half price)" },
    { drinkLabel: "Lager (with code SAVE)" }, { drinkLabel: "Lager with any full price meal" },
    { standing: "estimate" as const }, { drinkLabel: "" }, { drinkLabel: "Beer 2 for £3" },
    { sourceUrl: null }, { sourceUrl: "not a URL" }, { publisher: null },
    { priceGbp: 0 }, { priceGbp: -1 }, { priceGbp: 1.999 }, { priceGbp: 12.01 },
  ]) {
    const row = { ...item, ...change };
    expect(runtimeBundlePricesForCategory([row], "beer").listed, JSON.stringify(change)).toBeNull();
    expect(isRecordedPintPrice(row), JSON.stringify(change)).toBe(false);
    expect(hunt(row), JSON.stringify(change)).toEqual([]);
  }
});

it("compares Irish pints without treating a bottle or an unstated measure as a pint", () => {
  const beer = {
    venueId: "venue-ie-w237752111", category: "beer", drinkLabel: "Heineken",
    host: "bridgest.ie", sourceUrl: "https://bridgest.ie/drinks.html", observedAt: "2026-12-25",
  };
  const smaller = [undefined, "unknown", "bottle"].map((servingSize) =>
    iePriceRow({ ...beer, servingSize, priceEur: 5.3 })!,
  );
  expect(currentBaseListedPint(smaller)).toBeNull();
  const pint = iePriceRow({ ...beer, servingSize: "pint", priceEur: 5.9 })!;
  expect(currentBaseListedPint([...smaller, pint])?.priceGbp).toBe(5.9);
});

it("rejects unmarked cheap amounts in a shard and displays a marked full pint", () => {
  const day = "2024-12-16";
  const pubs = [["w42226803", "The Royal", "Runcorn", 53.342, -2.735, ""]];
  const ref = "w42226803";
  for (const value of [[195, day], [0, day, "pint"], [195, day, "half"], [1299, day, "pint"]]) {
    const listedPints = { [ref]: value };
    expect(ukBaseListedPintsMatchShard(listedPints, pubs)).toBe(false);
    expect(parseUkBaseShard({ pubs, listedPints })[0]?.listedPint).toBeUndefined();
  }
  const listedPints = { [ref]: [195, day, "pint"] };
  expect(ukBaseListedPintsMatchShard(listedPints, pubs)).toBe(true);
  const parsed = parseUkBaseShard({ pubs, listedPints });
  const restored = parseUkBaseRestoreResponse({ pub: parsed[0] }, "venue-uk-w42226803");
  expect(restored?.listedPint).toEqual([195, day, "pint"]);
  expect(parsed[0]?.listedPint).toEqual(restored?.listedPint);
  expect(ukBasePubsToGeoJSON(parsed).features[0]?.properties).toMatchObject({ listedPriceLabel: "£1.95" });
});

it("reads a named full pint from a pint-only website but skips half pints and time-limited prices", () => {
  const price = { price: "£1.99", age: "5 months ago", happyHour: false, label: "Bud Light" };
  expect(readCheapestPintPub([
    price, { ...price, happyHour: true }, { ...price, label: "Monday lager" },
    { ...price, label: "Half pint" }, { ...price, label: "Bud Light bottle" },
    { ...price, label: "Bud Light happy hour" }, { ...price, label: "Bud Light 0.0%" },
    { ...price, label: "Bud Light (with the app)" },
  ], "2026-12-18T13:24:40.084Z")).toEqual([
    { category: "beer", drinkLabel: "Bud Light", priceGbp: 1.99, servingSize: "Pint", observedAt: "2026-06-15" },
  ]);
});
