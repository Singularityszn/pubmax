import { expect, it } from "vitest";
import { basePubMenu } from "@/lib/harvestOverlayPrices.server";
import { iePriceBundleRowsFor } from "@/lib/iePriceBundle.server";
import { iePriceRow } from "@/lib/iePriceRow";
import { extraMenus } from "@/lib/irishMenuExtras.server";
import { menuBasketItems } from "@/lib/menuBasket";
import { venueMenuNote } from "@/lib/menuTerms";
import { hasReviewedMenuName } from "@/lib/reviewedMenuNames";
import { currentBaseListedPint } from "@/lib/ukBasePublishedPrices";

const dublin = "venue-ie-n6551427836";
const killarney = "venue-ie-n12178833840";

it.each([
  [dublin, 238, 30, 10],
  [killarney, 216, 44, 4],
] as const)("keeps each printed choice once at %s, including both unlabelled wine columns", async (id, count, columns, pints) => {
  const { rows } = await iePriceBundleRowsFor(id);
  const menu = basePubMenu(id, rows);
  expect(rows).toHaveLength(count);
  expect(menu).toHaveLength(count);
  const items = menuBasketItems(id, [], menu);
  expect(new Set(items.map((item) => item.id)).size).toBe(count);
  expect(new Set(menu.map((item) => JSON.stringify([item.name, item.servingSize]))).size).toBe(count);
  expect(menu.filter((item) => /^Price [12] · size not stated$/.test(item.servingSize ?? ""))).toHaveLength(columns);
  expect(rows.filter((item) => item.priceColumn)).toHaveLength(columns);
  expect(venueMenuNote(id)).toContain("wine");
  expect(rows.filter((r) => currentBaseListedPint([r]))).toHaveLength(pints);
  expect(currentBaseListedPint(rows)).toMatchObject({ priceGbp: 6.7, assumedPint: true });
});

it("separates the Dublin beer and cider bottles from draught prices and keeps one brunch", async () => {
  const { rows } = await iePriceBundleRowsFor(dublin);
  const menu = basePubMenu(dublin, rows);
  expect(menu.filter((v) => v.name === "Heineken 0.0")).toHaveLength(2);
  expect(menu).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: "Heineken 0.0", priceGbp: 6, servingSize: "Bottle" }),
    expect.objectContaining({ name: "Heineken 0.0", priceGbp: 6.5, servingSize: "Pint" }),
    expect.objectContaining({ name: "Bulmers Pt Btl", priceGbp: 7.5, servingSize: "Bottle" }),
  ]));
  expect(menu.some((v) => /^(?:Green|Red|Yellow|Blue) Spot\b/.test(v.name))).toBe(false);
  const brunch = extraMenus.filter((sheet) => sheet.venueId === dublin && sheet.kind === "package");
  expect(brunch.flatMap((s) => s.items.filter((i) => i.minor === 6000))).toHaveLength(1);
});

it("keeps the €4.20 Guinness half separate from the €6.70 assumed pint and the four whiskey flights", async () => {
  const { rows } = await iePriceBundleRowsFor(killarney);
  const menu = basePubMenu(killarney, rows);
  expect(menu.filter((v) => v.name === "Guinness")).toHaveLength(2);
  expect(menu).toContainEqual(expect.objectContaining({ name: "Guinness", priceGbp: 4.2, servingSize: "½ Pint" }));
  const packages = extraMenus.filter((sheet) => sheet.venueId === killarney && sheet.kind === "package");
  expect(packages).toHaveLength(1);
  const [sheet] = packages;
  if (!sheet) throw new Error("Missing Browne’s flights");
  expect(sheet.items.map((i) => i.minor)).toEqual([2800, 3200, 2800, 6500]);
  expect(sheet.items[0]?.label).toBe("Ring of Kerry whiskey flight");
  expect(menu).toContainEqual(expect.objectContaining({ name: "Ring of Kerry", priceGbp: 10.5 }));
  for (const item of sheet.items) {
    expect(item.serving).toBe("Per person");
    expect(iePriceRow({ ...sheet, ...item })).toBeNull();
    expect(menu.some((v) => v.name === item.label)).toBe(false);
  }
});

it("keeps the six Killarney bottles distinct from unmarked volumes", async () => {
  const { rows } = await iePriceBundleRowsFor(killarney);
  const drinks = basePubMenu(killarney, rows);
  const bottles = drinks.filter((v) => v.servingSize?.endsWith(" bottle"));
  expect(bottles).toHaveLength(6);
  expect(bottles.filter((v) => v.servingSize === "330ml bottle")).toHaveLength(5);
  expect(bottles).toEqual(expect.arrayContaining([
    expect.objectContaining({ name: "Heineken", servingSize: "330ml bottle", priceGbp: 6.8 }),
    expect.objectContaining({ name: "Cronin’s Cider", servingSize: "500ml bottle", priceGbp: 8.7 }),
  ]));
});

it("shows the milk surcharge with the Killarney coffee prices", () => {
  expect(venueMenuNote(killarney)).toContain("“+0.50c”");
  expect(venueMenuNote(killarney)).toContain("oat, almond, soya and coconut milk");
  expect(venueMenuNote(killarney)).toContain("Confirm the surcharge");
});

it("keeps the punch price without asserting that blackberry liqueur is alcohol-free", async () => {
  const { rows } = await iePriceBundleRowsFor(killarney);
  expect(rows.find((r) => r.drinkLabel === "The Devil’s Punch")).toMatchObject({
    category: "cocktail", priceGbp: 12, menuOnly: true,
  });
  expect(rows.find((r) => r.drinkLabel === "First Steps")?.category).toBe("alcohol-free");
  expect(venueMenuNote(killarney)).toContain("blackberry liqueur");
});

it("accepts the two €12 hot coffees only at the reviewed Killarney bar and price", async () => {
  const { rows } = await iePriceBundleRowsFor(killarney);
  const menu = basePubMenu(killarney, rows);
  for (const label of ["Irish Coffee", "Baileys Coffee"]) {
    const row = rows.find((v) => v.drinkLabel === label);
    if (!row) throw new Error("Missing " + label);
    expect(menu).toContainEqual(expect.objectContaining({ name: label, priceGbp: 12 }));
    expect(hasReviewedMenuName(row, label)).toBe(true);
    expect(hasReviewedMenuName({ ...row, venueId: dublin }, label)).toBe(false);
    expect(hasReviewedMenuName({ ...row, sourceUrl: "https://example.com/menu.pdf" }, label)).toBe(false);
    expect(hasReviewedMenuName({ ...row, priceGbp: 11 }, label)).toBe(false);
  }
});
