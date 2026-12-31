import { expect, it } from "vitest";
import { venueMenuNote } from "@/lib/menuTerms";
import { isAuthoritativeBundleRow, isListedMenuRow } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";

const id = "venue-fsp3yu";
const source = "https://www.oystershed.co.uk/wp-content/uploads/sites/87/2025/02/";

it("keeps the Oyster Shed wine colours and its own glass, bottle and magnum prices", async () => {
  const { rows } = await ukPriceBundleRowsFor(id);
  const list = rows.filter((row) => row.sourceUrl === source + "Wine-List-2026.pdf");
  expect(list).toHaveLength(129);
  expect(venueDisplayMenuUpdates(list)).toHaveLength(129);
  const price = (drinkLabel: string, servingSize: string) =>
    list.find((row) => row.drinkLabel === drinkLabel && row.servingSize === servingSize)?.priceGbp;
  expect(price("Nyetimber Classic Cuvee", "125ml")).toBe(13.5);
  expect(price("Nyetimber Classic Cuvee", "1.5L bottle")).toBe(139);
  expect(price("Esprit Marin Picpoul de Pinet", "175ml")).toBe(9.1);
  expect(price("Esprit Marin Picpoul de Pinet", "250ml")).toBe(12.35);
  expect(price("Esprit Marin Picpoul de Pinet", "750ml bottle")).toBe(36.5);
  expect(list.find((row) => row.drinkLabel === "Viña Torcida Rioja Blanco")?.drinkSubtype).toBe("wine-white");
  expect(list.filter((row) => row.category === "alcohol-free")).toHaveLength(4);
  expect(price("Esprit Marin Picpoul de Pinet", "125ml")).toBeUndefined();
  expect(venueMenuNote(id)).toContain("Wine prices include VAT. You can request a 125ml glass.");
});

it("shows 16 low and soft drinks without counting the Guinness or lemonade as beer pints", async () => {
  const { rows } = await ukPriceBundleRowsFor(id);
  const list = rows.filter((row) => row.sourceUrl === source + "Alcohol-Free-1.pdf");
  expect(list).toHaveLength(16);
  expect(list.every((row) => isListedMenuRow(row) && !row.assumedPint)).toBe(true);
  expect(list.filter((row) => row.category === "alcohol-free")).toHaveLength(8);
  expect(list.filter((row) => row.category === "soft-drink")).toHaveLength(8);
  const updates = venueDisplayMenuUpdates(list);
  expect(updates).toHaveLength(16);
  expect(updates).toContainEqual(expect.objectContaining({
    drinkName: "Guinness 0.0%", category: "alcohol-free", servingSize: "538ml", priceGbp: 6.3,
  }));
  expect(updates).toContainEqual(expect.objectContaining({
    drinkName: "Lemonade", category: "soft-drink", servingSize: "Pint", priceGbp: 4.15,
  }));
  const unsized = list.filter((row) => row.servingSize === "Not stated");
  expect(unsized).toHaveLength(4);
  expect(unsized.every((row) => row.menuOnly && !isAuthoritativeBundleRow(row))).toBe(true);
  expect(venueMenuNote(id)).toContain("optional 12.5% service charge for tables of four or more");
});
