import { expect, it } from "vitest";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { isAuthoritativeBundleRow, isListedMenuRow } from "@/lib/ukPriceBundle";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";
import { venueMenuNote } from "@/lib/menuTerms";

const lists = [
  ["venue-1aibna", "2026-12-31T16:37:47.340Z", "www.boathouseputney.co.uk", 8.7, 11.85, 35, 137.5],
  ["venue-17nbxyh", "2026-12-31T16:43:03.211Z", "www.thecoborn.co.uk", 8.85, 12.05, 35.5, 138],
] as const;

it.each(lists)("keeps the wine list and serving prices for %s", async (id, at, host, medium, large, bottle, magnum) => {
  const { rows } = await ukPriceBundleRowsFor(id);
  const menu = rows.filter((row) => row.observedAt === at && row.lane === "site-harvest");
  expect(menu).toHaveLength(119);
  expect(menu.every((row) => isListedMenuRow(row) && new URL(row.sourceUrl!).hostname === host)).toBe(true);
  const updates = venueDisplayMenuUpdates(menu);
  expect(updates).toHaveLength(119);
  const choices = updates.filter((row) => row.drinkName === "Esprit Marin Picpoul de Pinet");
  expect(choices).toHaveLength(3);
  expect(choices).toEqual(expect.arrayContaining([
    expect.objectContaining({ servingSize: "175ml", priceGbp: medium }),
    expect.objectContaining({ servingSize: "250ml", priceGbp: large }),
    expect.objectContaining({ servingSize: "750ml bottle", priceGbp: bottle }),
  ]));
  expect(updates.find((row) => row.drinkName === "Nyetimber Classic Cuvee" && row.servingSize === "1.5L bottle")?.priceGbp).toBe(magnum);
  const alternatives = updates.filter((row) => row.category === "alcohol-free");
  expect(alternatives.map((row) => row.servingSize).sort()).toEqual(["125ml", "125ml", "750ml bottle", "750ml bottle"]);
  expect(updates.every((row) => row.venueKey === id && !row.assumedPint)).toBe(true);
});

it("shows The Libertine's 14 printed prices without guessing which size each buys", async () => {
  const id = "venue-7fc3xi";
  const { rows } = await ukPriceBundleRowsFor(id);
  const menu = rows.filter((row) => row.observedAt === "2026-12-31T16:39:21.524Z" && row.lane === "site-harvest");
  expect(menu).toHaveLength(14);
  expect(menu.every((row) => row.servingSize === "Not stated" && row.menuOnly && !isAuthoritativeBundleRow(row))).toBe(true);
  expect(venueDisplayMenuUpdates(menu)).toHaveLength(14);
  expect(venueMenuNote(id)).toContain("Check the size");
});

it.each(lists)("uses the printed wine section when a name could describe more than one colour at %s", async (id, at) => {
  const { rows } = await ukPriceBundleRowsFor(id);
  const wines = rows.filter((row) => row.observedAt === at && row.category === "wine");
  const types = (name: string) => wines.filter((row) => row.drinkLabel === name).map((row) => row.drinkSubtype);
  expect(types("Viña Torcida Rioja Blanco")).toEqual(["wine-white", "wine-white", "wine-white"]);
  expect(types("Viña Torcida Rioja")).toEqual(["wine-red"]);
  expect(types("Nyetimber Rosé")).toEqual(["wine-sparkling"]);
  expect(types("Whispering Angel Côtes de Provence")).toEqual(["wine-rose", "wine-rose", "wine-rose", "wine-rose"]);
  expect(wines).toHaveLength(115);
  expect(wines.every((row) => row.printedStyle && row.drinkSubtype)).toBe(true);
});
