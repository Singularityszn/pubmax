import { describe, expect, it } from "vitest";
import { mapDrinkCoverage } from "@/lib/drinkCoverage";
import { listedDrinkCoverage } from "@/lib/listedDrinkCoverage";
import { groupVenuePrices, type VenuePrice } from "@/lib/venues";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import type { DrinkPriceUpdate } from "@/lib/drinkPriceUpdates";
import { venueMenuLookupKeys } from "@/lib/venueMenu";

const venues = groupVenuePrices([
  { pub_name: "The One", address: "1 Test Road", latitude: 51.5, longitude: -0.1, pint_name: "Amstel", price_gbp: 5 },
  { pub_name: "The Two", address: "2 Test Road", latitude: 51.51, longitude: -0.1, pint_name: "", price_gbp: null },
] as VenuePrice[]);
const first = venues[0]!;
const updates: DrinkPriceUpdate[] = ["Flat white", "Latte"].map((drinkName) => ({
  venueKey: venueMenuLookupKeys(first)[0]!, drinkName, category: "coffee", priceGbp: 3,
  observedAt: "2026-10-01", source: { label: "Pub menu", url: "https://example.com/menu", licence: "Facts only" }, lane: "publisher",
}));

describe("public drink coverage", () => {
  it.each([
    { pint_name: "BOTTLED BEER" },
    { pint_name: "Lager", measure: "half" },
    { pint_name: "330ml lager" },
    { pint_name: "Canned lager", measure: "pint" },
  ])("rejects explicit non-pint baseline rows: %j", (row) => {
    const pubs = groupVenuePrices([{ ...venues[0]!.prices[0], ...row }] as VenuePrice[]);
    expect(listedDrinkCoverage(pubs, [])).toMatchObject({ total: 1, pricedPubs: 0, counts: { beer: 0 } });
  });
  it.each([
    { drinkName: "Lager", servingSize: "pint", priced: 2 },
    { drinkName: "Lager", servingSize: "568 ml", priced: 2 },
    { drinkName: "Lager", servingSize: undefined, priced: 2 },
    { drinkName: "Lager", servingSize: "unknown", priced: 2 },
    { drinkName: "Lager", servingSize: "330ml", priced: 1 },
    { drinkName: "Lager", servingSize: "half pint", priced: 1 },
    { drinkName: "Bottled lager", servingSize: "pint", priced: 1 },
  ])("counts only qualifying pint menu updates: %j", ({ priced, ...row }) => {
    const update: DrinkPriceUpdate = { ...updates[0]!, ...row,
      venueKey: venueMenuLookupKeys(venues[1]!)[0]!, category: "beer" };
    expect(listedDrinkCoverage(venues, [update])).toMatchObject({ pricedPubs: priced, counts: { beer: priced } });
  });
  it.each([
    { drinkLabel: "Lager", servingSize: "pint", priced: 2 },
    { drinkLabel: "Lager", servingSize: "568ml", priced: 2 },
    { drinkLabel: "Lager", servingSize: undefined, priced: 2 },
    { drinkLabel: "Lager", servingSize: "unknown", priced: 2 },
    { drinkLabel: "Lager", servingSize: "Btl", priced: 1 },
    { drinkLabel: "Lager", servingSize: "half", priced: 1 },
    { drinkLabel: "BOTTLED BEER", servingSize: "pint", priced: 1 },
  ])("counts only qualifying bundle pints: %j", ({ priced, ...serving }) => {
    const row: UkPriceBundleRow = { venueId: venues[1]!.id, name: "The Two", category: "beer",
      priceGbp: 5, lane: "site-harvest", standing: "listed", sourceUrl: "https://example.com/menu",
      publisher: "Pub menu", observedAt: "2026-10-01", basis: null, sampleSize: null, ...serving };
    expect(listedDrinkCoverage(venues, [], new Map([[row.venueId, [row]]])))
      .toMatchObject({ pricedPubs: priced, counts: { beer: priced } });
    const pint: UkPriceBundleRow = { ...row, drinkLabel: "Stout", servingSize: "pint", priceGbp: 6 };
    expect(listedDrinkCoverage(venues, [], new Map([[row.venueId, [row, pint]]])))
      .toMatchObject({ pricedPubs: 2, counts: { beer: 2 } });
  });
  it("includes authoritative UK menu rows once without admitting estimates or other venue ids", () => {
    const row: UkPriceBundleRow = {
      venueId: venues[1]!.id, name: "The Two", category: "coffee", priceGbp: 3,
      lane: "site-harvest", standing: "listed", sourceUrl: "https://example.com/menu",
      publisher: "Pub menu", observedAt: "2026-10-01", basis: null, sampleSize: null,
    };
    const bundle = new Map([
      [venues[1]!.id, [row, { ...row, priceGbp: 4 }, { ...row, category: "wine", standing: "estimate" as const }]],
      ["unrelated-venue", [{ ...row, venueId: "unrelated-venue" }]],
    ]);
    expect(listedDrinkCoverage(venues, [], bundle)).toMatchObject({ total: 2, counts: { coffee: 1, wine: 0 } });
    expect(listedDrinkCoverage(venues, [], new Map([[venues[1]!.id, [{ ...row, category: "beer" }]]]))).toMatchObject({ pricedPubs: 2, counts: { beer: 2 } });
  });
  it("never counts a demo menu as public coverage", () => {
    expect(listedDrinkCoverage(venues, updates.map((row) => ({ ...row, lane: "demo" })))).toMatchObject({ counts: { coffee: 0 } });
  });
  it("counts a named pint only at the loaded pubs with a price for it", () => {
    const other = venues[1]!.id;
    const prices = new Map([[other, { venueId: other, category: "beer" as const, categoryLabel: "Guinness", priceGbp: 5, source: "listed-menu" as const }]]);
    expect(mapDrinkCoverage(venues, "beer", prices, "ready").greyPubIds).toEqual([first.id]);
    expect(mapDrinkCoverage(venues, "beer", null, "ready").greyPubIds).toEqual([other]);
  });
  it("counts map prices only for loaded pubs, without treating a partial read as complete", () => {
    const result = mapDrinkCoverage(venues, "coffee", new Map([
      [first.id, { venueId: first.id, category: "coffee", categoryLabel: "Coffee", priceGbp: 3, source: "community" }],
      ["outside-loaded-area", { venueId: "outside-loaded-area", category: "coffee", categoryLabel: "Coffee", priceGbp: 4, source: "community" }],
    ]), "partial");
    expect(result).toEqual({ count: 1, total: 2, status: "partial", greyPubIds: [venues[1]!.id] });
  });
});
