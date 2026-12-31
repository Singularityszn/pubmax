import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

import { isBeerPintBundleRow } from "@/lib/beerPintServing";
import { basePubMenu } from "@/lib/harvestOverlayPrices.server";
import { iePriceBundleRowsFor } from "@/lib/iePriceBundle.server";
import { iePriceRow } from "@/lib/iePriceRow";
import { menuBasketItems } from "@/lib/menuBasket";
import { hasReviewedMenuName } from "@/lib/reviewedMenuNames";
import { isAuthoritativeBundleRow } from "@/lib/ukPriceBundle";

const venue = "venue-ie-n5720905122";
const menu = "https://www.wyatthotel.com/cmsFiles/2026_drinks_menu.pdf";
const dessert = "https://www.wyatthotel.com/cmsFiles/oct2026_thewyatt_dessert_digital.pdf";

it("keeps the two Westport menus distinct and every serving available in the basket", async () => {
  const { rows } = await iePriceBundleRowsFor(venue);
  const drinks = basePubMenu(venue, rows);
  const basket = menuBasketItems(venue, [], drinks);
  expect(rows).toHaveLength(268);
  expect(drinks).toHaveLength(rows.length);
  expect(basket).toHaveLength(rows.length);
  expect(new Set(basket.map((entry) => entry.id)).size).toBe(rows.length);
  expect(new Set(rows.map((r) => r.sourceUrl))).toEqual(new Set([menu, dessert]));
  for (const r of rows) {
    const matches = drinks.filter((d) => d.name === r.drinkLabel && d.priceGbp === r.priceGbp &&
      d.servingSize === r.servingSize && d.provenance.sourceUrl === r.sourceUrl);
    expect(matches, r.drinkLabel).toHaveLength(1);
  }
  expect(drinks).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: "Herbal Tea (drinks menu)", priceGbp: 4 }),
    expect.objectContaining({ name: "Herbal Tea (dessert menu)", priceGbp: 3.5 }),
    expect.objectContaining({ name: "Maschio dei Cavalieri Prosecco", servingSize: "Quarter bottle", priceGbp: 9 }),
    expect.objectContaining({ name: "Bulmers Pint Bottle", servingSize: "568ml bottle", priceGbp: 6.9 }),
  ]));
});

it("gives the two €15 Martini choices separate basket entries", async () => {
  const { rows } = await iePriceBundleRowsFor(venue);
  const basket = menuBasketItems(venue, [], basePubMenu(venue, rows));
  const martinis = basket.filter((d) => d.name === "Gin Martini" || d.name === "Vodka Martini");
  expect(martinis).toHaveLength(2);
  expect(new Set(martinis.map((d) => d.id)).size).toBe(2);
  expect(martinis.every((d) => d.unitPence === 1500 && d.evidence.url === menu)).toBe(true);
});

it("keeps the six hot specials under their own heading on page 14", () => {
  const full = readFileSync("data/ie_prices/batches/2026-12-31-westport-cobblers.jsonl", "utf8");
  const drinks = full.trim().split("\n").map((line) => JSON.parse(line) as Record<string, unknown>);
  const specials = drinks.filter((r) => r.sourceSection === "Liqueur coffees / Hot ones");
  expect(specials.map((r) => r.drinkLabel)).toEqual([
    "Irish Coffee", "Baileys Coffee", "French Coffee", "Calypso Coffee", "Hot Whiskey", "Hot Port",
  ]);
  for (const item of specials) {
    expect(iePriceRow(item)).not.toBeNull();
    for (const patch of [
      { sourcePage: 13 }, { sourcePage: 13, sourceSection: "Hot drinks" }, { sourceSection: undefined },
      { sourcePage: 13, sourceSection: "Hot drinks", drinkLabel: `${item.drinkLabel} ` },
      { sourcePage: 13, sourceSection: "Hot drinks", drinkLabel: String(item.drinkLabel).toUpperCase().replace(" ", "  ") },
      { venueId: "venue-ie-n1" }, { sourceUrl: dessert }, { priceEur: 5 },
      { servingSize: "Pint" }, { terms: "With dinner only" }, { sourceSection: "Hot ones after 9pm" },
    ]) expect(iePriceRow({ ...item, ...patch })).toBeNull();
  }
});

it("uses the printed Westport beer pints without counting halves, bottles, cider or zero alcohol", async () => {
  const { rows } = await iePriceBundleRowsFor(venue);
  const pints = rows.filter((row) => isAuthoritativeBundleRow(row) && isBeerPintBundleRow(row));
  expect(pints).toHaveLength(11);
  expect(pints.every((r) => r.category === "beer" && r.servingSize === "Pint" && !r.assumedPint)).toBe(true);
  expect(Math.min(...pints.map((r) => r.priceGbp))).toBe(5.8);
  expect(rows.filter((r) => r.servingSize === "Half pint" && r.priceGbp === 3.8)).toHaveLength(15);
});

it("limits the four liqueur coffees to the printed €9 lines at Cobbler’s", async () => {
  const { rows } = await iePriceBundleRowsFor(venue);
  for (const label of ["Irish Coffee", "Baileys Coffee", "Calypso Coffee", "French Coffee"]) {
    const row = rows.find((r) => r.drinkLabel === label);
    if (!row) throw new Error(`Missing ${label}`);
    expect(hasReviewedMenuName(row, label)).toBe(true);
    expect(isAuthoritativeBundleRow(row)).toBe(false);
    for (const change of [
      { venueId: "venue-ie-n1" }, { publisher: "example.com" }, { sourceUrl: dessert },
      { priceGbp: 8 }, { observedAt: "2026-12-30" }, { servingSize: "Pint" }, { priceColumn: 1 },
    ]) {
      expect(hasReviewedMenuName({ ...row, ...change }, label)).toBe(false);
    }
    expect(hasReviewedMenuName({ ...row, drinkLabel: "Another coffee" }, "Another coffee")).toBe(false);
  }
});
