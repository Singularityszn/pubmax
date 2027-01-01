import { expect, it } from "vitest";
import { basePubMenu } from "@/lib/harvestOverlayPrices.server";
import { iePriceBundleRowsFor } from "@/lib/iePriceBundle.server";
import { iePriceRow } from "@/lib/iePriceRow";
import { extraMenus } from "@/lib/irishMenuExtras.server";
import { menuBasketItems } from "@/lib/menuBasket";
import { venueMenuNote } from "@/lib/menuTerms";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";

const id = "venue-ie-n14078952701";
const menu = "https://www.adegawinebar.ie/_files/ugd/f2e73e_55a5e0f98353465bb34d915fe694b95f.pdf";
const previous = "https://www.adegawinebar.ie/_files/ugd/f2e73e_5f0eabcec0e4410b964d32bc946ead41.pdf";

it("keeps all the glass and bottle choices from Adega’s linked drinks list", async () => {
  const { rows } = await iePriceBundleRowsFor(id);
  const drinks = basePubMenu(id, rows);
  const basket = menuBasketItems(id, [], drinks);
  expect(rows).toHaveLength(155);
  expect(drinks).toHaveLength(155);
  expect(new Set(basket.map((entry) => entry.id)).size).toBe(155);
  expect(drinks.every((d) => d.provenance.sourceUrl === menu)).toBe(true);
  expect(drinks.filter((d) => d.servingSize === "Bottle")).toHaveLength(70);
  expect(drinks.filter((d) => d.servingSize === "Glass")).toHaveLength(85);
  expect(drinks).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: "Barocco, Frizzante Prosecco DOC", servingSize: "Glass", priceGbp: 10 }),
    expect.objectContaining({ name: "Gremillet, Brut Selection Champagne", servingSize: "Glass", priceGbp: 20 }),
    expect.objectContaining({ name: "Gremillet, Brut Selection Champagne", servingSize: "Bottle", priceGbp: 75 }),
    expect.objectContaining({ name: "White Negroni", priceGbp: 13 }),
  ]));
  expect(venueMenuNote(id)).toContain("June 2024");
});

it("keeps the €6 Guinness glass out of the pint comparison", async () => {
  const { rows } = await iePriceBundleRowsFor(id);
  expect(rows.filter((r) => r.category === "beer")).toHaveLength(9);
  expect(rows.find((r) => r.drinkLabel === "Guinness")).toMatchObject({ servingSize: "Glass", priceGbp: 6 });
  expect(rows.some((r) => r.assumedPint)).toBe(false);
  expect(currentBaseListedPint(rows)).toBeNull();
});

it("keeps historical price changes and distinct measures without repeating the newer list", async () => {
  const sheets = extraMenus.filter((sheet) => sheet.venueId === id);
  expect(sheets).toHaveLength(1);
  const [old] = sheets;
  if (!old) throw new Error("The earlier Adega menu is missing");
  expect(old).toMatchObject({ kind: "archived", sourceUrl: previous });
  expect(old.caption).toContain("11 November 2023");
  expect(old.items).toHaveLength(59);
  expect(old.terms).toContain("omit");
  const { rows } = await iePriceBundleRowsFor(id);
  const key = (label: string) => label.normalize("NFKD").toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const item of old.items) {
    const unchanged = rows.some((row) => key(row.drinkLabel ?? "") === key(item.label) &&
      (!item.serving || row.servingSize === item.serving) && Math.round(row.priceGbp * 100) === item.minor);
    expect(unchanged, item.label).toBe(false);
  }
  // Both €10 Kirs list crème de cassis and Prosecco. Keep the newer name only.
  expect(rows).toContainEqual(expect.objectContaining({ drinkLabel: "Kir Frizzante", priceGbp: 10 }));
  for (const phrase of ["Geil", "Crazy Creatures", "Nirvana", "Bellini", "Regal Rogue", "Kir Royal"]) {
    expect(old.items.some((i) => i.label.includes(phrase)), phrase).toBe(false);
  }
  expect(old.items).toContainEqual(expect.objectContaining({ label: "White Negroni", minor: 1100 }));
  expect(old.items.filter((i) => i.serving === "35ml").map((i) => i.minor)).toEqual([500, 600, 700]);
  expect(old.items.filter((i) => i.serving === "70ml").map((i) => i.minor)).toEqual([1000, 1200, 1400]);
  for (const item of old.items) expect(iePriceRow({ ...old, ...item })).toBeNull();
});
