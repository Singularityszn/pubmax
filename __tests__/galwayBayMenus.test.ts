import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { isBeerPintBundleRow } from "@/lib/beerPintServing";
import { basePubMenu } from "@/lib/harvestOverlayPrices.server";
import { iePriceRow, irishPricesByVenue } from "@/lib/iePriceRow";
import { isAuthoritativeBundleRow, isListedMenuRow } from "@/lib/ukPriceBundle";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";

function readings(batch: string) {
  return readFileSync(`data/ie_prices/batches/${batch}.jsonl`, "utf8").trimEnd().split("\n")
    .map((line) => JSON.parse(line) as Record<string, unknown>);
}

const drinks = readings("2026-12-31-galway-bay-taps");
const measures = drinks.filter((r) => r.menuOnly && ["Stem", "33cl", "Pint"].includes(String(r.servingSize)));

it("shows each operator price on both menus with its own serving", () => {
  const venues = irishPricesByVenue(drinks);
  expect(venues.size).toBe(6);
  expect(drinks).toHaveLength(116);
  for (const [id, prices] of venues) {
    const originals = drinks.filter((r) => r.venueId === id);
    const expected = originals.map((r) => [r.drinkLabel, r.servingSize ?? "Not stated", r.priceEur]).sort();
    const page = venueDisplayMenuUpdates(prices);
    const menu = basePubMenu(id, prices);
    expect(page.map((r) => [r.drinkName, r.servingSize, r.priceGbp]).sort()).toEqual(expected);
    expect(menu.map((r) => [r.name, r.servingSize, r.priceGbp]).sort()).toEqual(expected);
  }
});

it("keeps stems, 33cl pours, hard ginger beer and low alcohol beer out of full beer pints", () => {
  expect(measures).toHaveLength(15);
  for (const input of measures) {
    const row = iePriceRow(input)!;
    expect(row, String(input.drinkLabel)).not.toBeNull();
    expect(isListedMenuRow(row)).toBe(true);
    expect(row.servingSize).toBe(input.servingSize);
    expect(isAuthoritativeBundleRow(row)).toBe(false);
    expect(isBeerPintBundleRow(row)).toBe(false);
    for (const patch of [
      { venueId: "venue-ie-n1" }, { sourceUrl: "https://example.invalid" }, { publisher: "example.invalid" },
      { observedAt: "2026-12-30" }, { priceGbp: 12 }, { drinkLabel: "Another drink" },
    ]) expect(isListedMenuRow({ ...row, ...patch })).toBe(false);
  }
  const stems = measures.filter((r) => r.servingSize === "Stem");
  expect(stems).toHaveLength(6);
  for (const input of stems) {
    for (const patch of [
      { menuOnly: undefined }, { originalServing: "Pint" }, { package: "Can" }, { assumedPint: true },
      { sourceOutlet: "Terrace" }, { terms: "Admission required" }, { priceEur: 7.25 },
    ]) expect(iePriceRow({ ...input, ...patch })).toBeNull();
  }
});

it("retains older receipts but shows one current price for each matching pint", () => {
  const pubs = irishPricesByVenue([...readings("2026-12-25-getpint"), ...drinks]);
  for (const [id, drink, amount] of [
    ["venue-ie-n10267923714", "Beamish", 5.5], ["venue-ie-n10267923714", "Coors", 6.8],
    ["venue-ie-n10267923714", "Orchard Thieves", 6.8], ["venue-ie-w270805425", "Guinness", 6.25],
  ] as const) {
    const rows = pubs.get(id)!;
    expect(rows.filter((r) => r.drinkLabel === drink)).toHaveLength(2);
    const menu = basePubMenu(id, rows);
    expect(menu.filter((r) => r.name === drink)).toMatchObject([{ name: drink, priceGbp: amount }]);
  }
});
