import { expect, it } from "vitest";
import { basePubMenu } from "@/lib/harvestOverlayPrices.server";
import { iePriceBundleRowsFor } from "@/lib/iePriceBundle.server";
import { menuBasketItems } from "@/lib/menuBasket";
import { venueMenuNote } from "@/lib/menuTerms";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import { namedBundleMenuUpdates } from "@/lib/venuePriceUpdates";

const id = "venue-ie-n11775261500";

it("lists each Recess wine serving once without inventing a bottle or comparing a pint", async () => {
  const { rows } = await iePriceBundleRowsFor(id);
  const menu = basePubMenu(id, rows);
  expect(menu).toHaveLength(112);
  expect(new Set(menu.map(item => item.id)).size).toBe(112);
  expect(new Set(menuBasketItems(id, [], menu).map(item => item.id)).size).toBe(112);
  expect(new Set(menu.map(item => JSON.stringify([item.name.toLowerCase(), item.servingSize]))).size).toBe(112);
  expect(menu.filter(item => item.servingSize === "Glass")).toHaveLength(21);
  expect(menu.filter(item => item.servingSize === "Not stated")).toHaveLength(89);
  expect(rows.every(row => row.menuOnly && row.category === "wine" && !row.assumedPint)).toBe(true);
  expect(namedBundleMenuUpdates(rows)).toEqual([]);
  expect(currentBaseListedPint(rows)).toBeFalsy();
});

it("keeps the Recess glass, half bottle and magnum separate from unspecified servings", async () => {
  const { rows } = await iePriceBundleRowsFor(id);
  const menu = basePubMenu(id, rows);
  expect(menu.filter(item => item.name.endsWith(" NV"))).toHaveLength(15);
  expect(menu.filter(item => / (?:19|20)\d\d$/.test(item.name))).toHaveLength(97);
  const champagne = menu.filter(item => item.name === "Taittinger Brut NV");
  expect(champagne).toHaveLength(3);
  expect(champagne).toEqual(expect.arrayContaining([
    expect.objectContaining({ servingSize: "Glass", priceGbp: 24 }),
    expect.objectContaining({ servingSize: "Half bottle", priceGbp: 65 }),
    expect.objectContaining({ servingSize: "Not stated", priceGbp: 110 }),
  ]));
  const brunello = menu.filter(item => /Brunello di Montalcino, Castello di Romitorio 2021/i.test(item.name));
  expect(brunello).toHaveLength(2);
  expect(brunello).toEqual(expect.arrayContaining([
    expect.objectContaining({ servingSize: "1.5L bottle", priceGbp: 410 }),
    expect.objectContaining({ servingSize: "Not stated", priceGbp: 180 }),
  ]));
  const note = venueMenuNote(id);
  expect(note).toContain("euros");
  expect(note).toContain("sulphites");
  expect(note).toContain("magnum");
});
