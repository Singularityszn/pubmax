import { expect, it } from "vitest";
import { basePubMenu } from "@/lib/harvestOverlayPrices.server";
import { iePriceBundleRowsFor } from "@/lib/iePriceBundle.server";
import { menuBasketItems } from "@/lib/menuBasket";
import { venueMenuNote } from "@/lib/menuTerms";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";
import { namedBundleMenuUpdates } from "@/lib/venuePriceUpdates";

const pub = "venue-ie-w662919753";

it("keeps the Bohemian’s six wine glasses separate from the 26 bottles without inventing volumes", async () => {
  const { rows } = await iePriceBundleRowsFor(pub);
  const menu = basePubMenu(pub, rows);
  const wines = menu.filter(drink => drink.category === "wine");
  expect(wines).toHaveLength(32);
  expect(new Set(wines.map(drink => drink.name)).size).toBe(26);
  expect(new Set(wines.map(drink => JSON.stringify([drink.name, drink.servingSize]))).size).toBe(32);
  expect(wines.filter(drink => drink.servingSize === "Bottle")).toHaveLength(26);
  const glasses = wines.filter(drink => drink.servingSize === "Glass");
  expect(glasses).toHaveLength(6);
  for (const wine of glasses) {
    expect(wine.priceGbp).toBe(9);
    expect(wines.some(item => item.name === wine.name && item.servingSize === "Bottle")).toBe(true);
  }
  expect(wines.find(item => item.name === "Charles Simon Supreme Brut")?.priceGbp).toBe(80);
  expect(wines.find(item => item.name === "Ceccato (Pinot Grigio)" && item.servingSize === "Bottle")?.priceGbp).toBe(28);
  expect(wines.find(item => item.name === "Ceccato (Chardonnay)" && item.servingSize === "Bottle")?.priceGbp).toBe(29);
  expect(new Set(menuBasketItems(pub, [], wines).map(item => item.id)).size).toBe(32);
});

it("keeps the two existing pints at the Dublin pub and spells out the conditions on the undated list", async () => {
  const { rows } = await iePriceBundleRowsFor(pub);
  const wines = rows.filter(row => row.category === "wine");
  expect(wines).toHaveLength(32);
  expect(wines.every(row => row.menuOnly && !row.assumedPint && row.publisher === "bohemianpub.ie")).toBe(true);
  expect(namedBundleMenuUpdates(wines)).toEqual([]);
  expect(currentBaseListedPint(wines)).toBeFalsy();
  expect(currentBaseListedPint(rows)).toMatchObject({ priceGbp: 6.6, observedAt: "2026-12-01" });
  const menu = basePubMenu(pub, rows);
  expect(menu.filter(item => item.servingSize === "pint")).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: "Guinness", priceGbp: 6.6 }),
    expect.objectContaining({ name: "Heineken", priceGbp: 7.1 }),
  ]));
  expect(new Set(menu.map(item => item.id)).size).toBe(menu.length);
  const note = venueMenuNote(pub);
  expect(note).toContain("euros");
  expect(note).toContain("undated");
  expect(note).toContain("7pm");
});
