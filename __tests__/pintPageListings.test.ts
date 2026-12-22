import { expect, it } from "vitest";

import pack from "@/data/uk_prices/pint_pages.json";
import { curatedVenuePriceUpdatesFor } from "@/lib/curatedVenuePriceUpdates.server";
import { readHarvestOverlayPrices } from "@/lib/harvestOverlayPrices.server";
import { pintPageListings } from "@/lib/harvest/pintPageListings";
import { directoryMenuIndex } from "@/lib/harvest/directoryListings";
import { authoritativeBundleRows, isListedMenuRow, parseUkPriceBundleRows } from "@/lib/ukPriceBundle";
import { isLivePintBundleRow } from "@/lib/priceRowEligibility.mjs";
import { runtimeBundlePricesForCategory, runtimePintBundleRows } from "@/lib/runtimeBundlePrices";
import { decodeReviewedListings, encodeReviewedListings } from "@/lib/reviewedListings.server";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";

it("accepts a named price on the pub's own listing with a dated receipt and no guessed volume", () => {
  const item = pack.rows.find((row) => row.venueId === "venue-ox29s4" && row.drinkLabel === "PRAVHA")!;
  const only = { ...pack, rows: [item] };
  const [page] = pintPageListings(only);
  expect(page).toMatchObject({ dateBasis: "read", priceSource: "Pint Prices", priceGbp: 5.95 });
  expect(page?.servingSize).toBeUndefined();
  for (const change of [
    { sourceUrl: "https://www.pint-prices.com/" },
    { sourceUrl: "https://www.pint-prices.com/borough-results/Westminster" },
    { sourceUrl: item.sourceUrl + "?view=all" },
    { sourceUrl: item.sourceUrl.replace("www.pint-prices.com", "example.org") },
    { priceGbp: 1.95 }, { priceGbp: 5.954 }, { receiptSha256: "" }, { position: 0 },
    { readAt: "2026-01-01" }, { observedAt: "2031-01-01" }, { venueName: "" },
    { category: "beer", servingSize: "Pitcher" },
  ]) {
    expect(() => pintPageListings({ ...only, rows: [{ ...item, ...change }] })).toThrow();
  }
  expect(() => pintPageListings({ ...only, source: "Elsewhere" })).toThrow();
  expect(() => pintPageListings({ ...only, rows: [item, { ...item, venueId: "venue-unknown" }] })).toThrow();
  expect(pintPageListings({ ...only, rows: [{ ...item, servingSize: "Pint", priceGbp: 1.95 }] })).toHaveLength(1);
});

it("fills a gap from a public pub page and keeps cider distinct from beer", async () => {
  const id = "venue-ox29s4";
  const { rows } = await ukPriceBundleRowsFor(id);
  const pravha = rows.find((row) => row.drinkLabel === "PRAVHA")!;
  expect(pravha).toMatchObject({ priceGbp: 5.95, publisher: "Pint Prices", category: "beer" });
  expect(pravha.servingSize).toBeUndefined();
  expect(authoritativeBundleRows(rows)).toContain(pravha);
  const index = directoryMenuIndex([], [], pack);
  expect(index.matches(pravha)).toBe(true);
  for (const change of [{ priceGbp: 1.95 }, { servingSize: "Pint" }, { observedAt: "2026-11-19" },
    { venueId: "venue-other" }, { sourceUrl: "https://www.pint-prices.com/" }]) {
    expect(index.matches({ ...pravha, ...change })).toBe(false);
  }
  const result = await curatedVenuePriceUpdatesFor({ id, prices: [] });
  expect(result?.drink).toContainEqual(expect.objectContaining({
    drinkName: "ASPALL CYDER", category: "other", priceGbp: 6.4,
  }));
});

it("adds the Richmond Moretti to the menu without replacing a dated pint", async () => {
  const id = "venue-1le6bdi";
  const { rows } = await ukPriceBundleRowsFor(id);
  const extra = rows.find((row) => row.publisher === "Pint Prices" && row.drinkLabel === "Moretti")!;
  expect(extra).toMatchObject({ priceGbp: 8.15, servingSize: "Pint", menuOnly: true });
  expect(isListedMenuRow(extra)).toBe(true);
  expect(authoritativeBundleRows(rows)).not.toContain(extra);
  expect(runtimePintBundleRows([extra])).toEqual([]);
  expect(isLivePintBundleRow(extra)).toBe(false);
  expect(parseUkPriceBundleRows([{ ...extra, publisher: "Another directory" }])).toEqual([]);
  expect(parseUkPriceBundleRows([{ ...extra, sourceUrl: "https://www.pint-prices.com/" }])).toEqual([]);
  expect((await readHarvestOverlayPrices(id)).listedPrice?.priceGbp).toBe(6.5);
  const result = await curatedVenuePriceUpdatesFor({ id, prices: [] });
  expect(result?.drink).toContainEqual(expect.objectContaining({ drinkName: "Moretti", priceGbp: 8.15 }));
});

it("keeps the first read date when a current page repeats July and does not convert a bottle into a pint", async () => {
  const result = await readHarvestOverlayPrices("venue-uk-w621810794");
  expect(result.listedPrice).toBeUndefined();
  const drink = result.drinkMenu?.find((item) => item.name === "Corona (bottle)");
  expect(drink).toMatchObject({ servingSize: "330ml", priceGbp: 5.55 });
  expect(drink?.provenance.observedAt).toMatch(/^2026-07-03/);
  const menu = await readHarvestOverlayPrices("venue-uk-w90494407");
  expect(menu.listedPrice?.priceGbp).toBe(5.8);
  expect(menu.drinkMenu?.find((item) => item.name === "NECK OIL")?.priceGbp).toBe(7.2);
});

it("keeps the operator’s own Cruzcampo and excludes competing read-only aliases", async () => {
  const { rows } = await ukPriceBundleRowsFor("venue-1137z1c");
  expect(rows.filter((row) => row.drinkLabel?.toLowerCase() === "cruzcampo")).toMatchObject([{
    priceGbp: 6.5, lane: "site-harvest",
  }]);
  const kingsHead = await readHarvestOverlayPrices("venue-uk-n2362372376");
  for (const [name, price] of [["Doom Bar", 4.35], ["Wingman", 5.65]] as const) {
    const matches = kingsHead.drinkMenu?.filter((item) => item.name.toLowerCase().includes(name.toLowerCase()));
    expect(matches).toMatchObject([{ priceGbp: price }]);
  }
});

it("keeps the previous record date and drops a repeated quote from a former operator", () => {
  const pravha = pack.rows.find((row) => row.venueId === "venue-ox29s4" && row.drinkLabel === "PRAVHA")!;
  expect(pravha.readAt).toMatch(/^2026-12-19/);
  expect(pravha.observedAt).toMatch(/^2026-11-09/);
  expect(pack.rows.some((row) => row.venueId === "venue-10paqy" && row.drinkLabel === "CARLSBERG")).toBe(false);
  for (const id of ["venue-1451o7c", "venue-1qwm0di"]) {
    expect(pack.rows.some((row) => row.venueId === id && row.drinkLabel === "ABBOT ALE")).toBe(true);
    expect(pack.rows.some((row) => row.venueId === id && row.drinkLabel === "ESTRELLA GALICICA")).toBe(false);
  }
});

it("keeps an unmeasured soft drink on its own pub menu and out of comparisons", async () => {
  const item = pack.rows[0]!;
  const source = { ...item, category: "soft-drink", drinkLabel: "COKE", priceGbp: 2, servingSize: "Not stated", additional: true };
  expect(pintPageListings({ ...pack, rows: [source] })).toHaveLength(1);
  for (const change of [{ servingSize: "Pint" }, { additional: undefined }, { category: "wine" }]) {
    expect(() => pintPageListings({ ...pack, rows: [{ ...source, ...change }] })).toThrow();
  }
  const { rows } = await ukPriceBundleRowsFor("venue-mcr-ib873t");
  const drinks = rows.filter(row => row.publisher === "Pint Prices" && row.drinkLabel === "COKE");
  expect(drinks).toMatchObject([{ category: "soft-drink", priceGbp: 2, servingSize: "Not stated", menuOnly: true }]);
  expect(isListedMenuRow(drinks[0]!)).toBe(true);
  expect(authoritativeBundleRows(drinks)).toEqual([]);
  expect(runtimeBundlePricesForCategory(drinks, "beer")).toEqual({ listed: null, estimate: null });
  expect(runtimeBundlePricesForCategory(drinks, "soft-drink")).toEqual({ listed: null, estimate: null });
  expect(isLivePintBundleRow(drinks[0]!)).toBe(false);
});

it("keeps the July Air Hostess quote without inventing an explicit serving", async () => {
  const { rows } = await ukPriceBundleRowsFor("venue-uk-w361337827");
  const items = rows.filter(row => row.publisher === "Pint Prices");
  expect(items).toMatchObject([{
    category: "beer", drinkLabel: "AMSTEL", observedAt: "2026-07-03T23:10:47+00:00", priceGbp: 4.8,
  }]);
  expect(items[0]?.servingSize).toBeUndefined();
});

it("keeps each additional Haywain quote on the menu without displacing the pub’s own prices", async () => {
  const { rows } = await ukPriceBundleRowsFor("venue-uk-n288853745");
  const extra = rows.filter(row => row.publisher === "Pint Prices");
  expect(extra).toHaveLength(2);
  expect(extra.every(row => row.menuOnly && isListedMenuRow(row))).toBe(true);
  expect(authoritativeBundleRows(extra)).toEqual([]);
  expect(runtimeBundlePricesForCategory(rows, "beer").listed?.priceGbp).toBe(4);
  expect(runtimeBundlePricesForCategory(extra, "other").listed).toBeNull();
});

it("refuses prepared listing positions that changed after the build", () => {
  const pubs = { "venue-1le6bdi": { rows: [3, 14] } };
  const raw = encodeReviewedListings("build-1", pubs);
  expect(decodeReviewedListings(raw, "build-1")).toEqual(pubs);
  expect(() => decodeReviewedListings(raw.replace("14", "15"), "build-1")).toThrow("damaged");
  expect(() => decodeReviewedListings(raw, "build-2")).toThrow("another revision");
});
