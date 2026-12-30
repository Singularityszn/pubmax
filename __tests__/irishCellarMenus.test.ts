import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { iePriceRow, irishPricesByVenue } from "@/lib/iePriceRow";
import { iePriceBundleRowsFor } from "@/lib/iePriceBundle.server";
import { menuBasketItems } from "@/lib/menuBasket";
import { basePubMenu } from "@/lib/harvestOverlayPrices.server";
import { venueMenuNote } from "@/lib/menuTerms";
import { isAuthoritativeBundleRow, isListedMenuRow } from "@/lib/ukPriceBundle";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";

function entries(group: "batches" | "superseded") {
  const raw = readFileSync(`data/ie_prices/${group}/2026-12-29-irish-bars-and-cellars.jsonl`, "utf8");
  return raw.trimEnd().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
}
const additions = entries("batches");
const rowsFor = (id: string) => additions.filter((x) => x.venueId === id);

it("uses the reviewed wine and shot names without admitting a changed price, venue or condition", () => {
  const selected = additions.filter((row) => /^(CLOS TUE-BOEUF|After Eight$|NV Paul Gosset, Le Montre|NV Ulysse Collin.*Drink-in only)/.test(String(row.drinkLabel)));
  expect(selected.length).toBeGreaterThan(4);
  for (const source of selected) {
    expect(iePriceRow(source)).not.toBeNull();
    for (const patch of [{ priceEur: 1 }, { venueId: "venue-ie-n1" }, { sourceUrl: "https://example.invalid" },
      { drinkLabel: source.drinkLabel + " after 8pm" }, { terms: "with dinner" }, { sourceSection: "Friday only" }]) {
      expect(iePriceRow({ ...source, ...patch })).toBeNull();
    }
  }
});

it("keeps the printed pb and Snipe wine sizes off the comparison list", () => {
  const selected = additions.filter((row) => row.servingSize === "pb" || row.servingSize === "Snipe");
  expect(selected).toHaveLength(11);
  for (const input of selected) {
    const row = iePriceRow(input)!;
    expect(row).not.toBeNull();
    expect(row.servingSize).toBe(input.servingSize);
    expect(isListedMenuRow(row)).toBe(true);
    expect(isAuthoritativeBundleRow(row)).toBe(false);
    expect(venueDisplayMenuUpdates([row])).toHaveLength(1);
    for (const patch of [{ venueId: "venue-ie-n1" }, { sourceUrl: "https://example.invalid" }, { priceGbp: 8.5 }]) {
      expect(isListedMenuRow({ ...row, ...patch })).toBe(false);
    }
    if (input.servingSize === "pb") {
      for (const patch of [{ menuOnly: undefined }, { package: "Bottle" }, { category: "beer" }, { terms: "after 7pm" }]) {
        expect(iePriceRow({ ...input, ...patch })).toBeNull();
      }
    }
  }
  const prosecco = rowsFor("venue-ie-n697570678").filter((r) => r.drinkLabel === "PROSECCO SPUMANTE");
  expect(prosecco.map((x) => [x.servingSize, x.priceEur])).toEqual([["Bottle", 42.5], ["Snipe", 9.5]]);
});

it("shows the terms with the drinks without assuming a discounted single price", () => {
  const taylors = rowsFor("venue-ie-n9925226609");
  expect(taylors).toHaveLength(31);
  expect(taylors.every((r) => r.menuOnly)).toBe(true);
  expect(venueMenuNote("venue-ie-n9925226609")).toMatch(/20%.*Sunday to Thursday.*bank holiday Sundays/);
  expect(venueMenuNote("venue-ie-n12339780852")).toMatch(/€15.*takeaway.*only/i);
  expect(venueMenuNote("venue-ie-n697570678")).toMatch(/10%.*five/);
  expect(venueMenuNote("venue-ie-w1050331704")).toMatch(/9am.*€0.60/);
  expect(venueMenuNote("venue-ie-w177705346")).toContain("breakfast");
  expect(venueMenuNote("venue-ie-n5008337294")).toContain("pb");
});

it("retains every drink in the menu and the basket, without assigning old scores to other products", async () => {
  const prior = irishPricesByVenue(entries("superseded"));
  for (const id of new Set(additions.map((r) => String(r.venueId)))) {
    const { rows } = await iePriceBundleRowsFor(id);
    const drinks = basePubMenu(id, rows);
    const basket = menuBasketItems(id, [], drinks);
    expect(new Set(basket.map((entry) => entry.id)).size).toBe(basket.length);
    for (const price of rowsFor(id)) {
      const row = iePriceRow(price)!;
      expect(row, String(price.drinkLabel)).not.toBeNull();
      expect(drinks.some((d) => d.name === row.drinkLabel && d.priceGbp === price.priceEur &&
        d.provenance.sourceUrl === row.sourceUrl && d.servingSize === row.servingSize), row.drinkLabel).toBe(true);
      expect(basket.some((e) => e.name === row.drinkLabel && e.unitPence === Math.round(row.priceGbp * 100) &&
        e.evidence.url === row.sourceUrl), row.drinkLabel).toBe(true);
    }
    for (const old of basePubMenu(id, prior.get(id) ?? [])) {
      expect(drinks.some((d) => d.id === old.id || d.previousRatings?.some((p) => p.id === old.id))).toBe(false);
    }
  }
});
