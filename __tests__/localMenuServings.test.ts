import { expect, it } from "vitest";
import { basePubMenu } from "@/lib/harvestOverlayPrices.server";
import { venueMenuNote } from "@/lib/menuTerms";
import { hasReviewedMenuName } from "@/lib/reviewedMenuNames";
import { isAuthoritativeBundleRow, isListedMenuRow } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";

const menus = [
  ["venue-uk-n823564051", "2026-12-31T15:43:35.686Z", 14, "sample dessert prices"],
  ["venue-uk-n13845442142", "2026-12-31T12:38:29.450Z", 26, "Oat or soya milk also costs 80p extra"],
  ["venue-uk-w237794203", "2026-12-31T12:22:03.438Z", 9, "Baileys costs £1 extra"],
  ["venue-uk-w276996792", "2026-12-31T12:46:06.802Z", 17, "Sunday lunch dessert menu"],
] as const;

it.each(menus)("keeps the printed terms and prices for %s out of standard comparisons", async (id, day, count, terms) => {
  const { rows } = await ukPriceBundleRowsFor(id);
  const source = rows.filter((row) => row.observedAt === day && row.lane === "site-harvest");
  expect(source).toHaveLength(count);
  expect(venueMenuNote(id)).toContain(terms);
  const list = basePubMenu(id, source);
  expect(list).toHaveLength(count);
  for (const row of source) {
    expect(row.menuOnly).toBe(true);
    expect(isListedMenuRow(row)).toBe(true);
    expect(isAuthoritativeBundleRow(row)).toBe(false);
    expect(list).toContainEqual(expect.objectContaining({
      name: row.drinkLabel, priceGbp: row.priceGbp, servingSize: row.servingSize,
    }));
  }
});

it("keeps both espresso sizes at Cork & Coffee without counting add-ons as drinks", async () => {
  const [id, day] = menus[1];
  const { rows } = await ukPriceBundleRowsFor(id);
  const list = basePubMenu(id, rows.filter((row) => row.observedAt === day));
  expect(list.filter((drink) => drink.name === "Espresso")).toEqual(expect.arrayContaining([
    expect.objectContaining({ servingSize: "Single", priceGbp: 2.95 }),
    expect.objectContaining({ servingSize: "Double", priceGbp: 3.55 }),
  ]));
  expect(list.find((drink) => drink.name === "Pot of Tea")).toMatchObject({ servingSize: "Pot", priceGbp: 3.4 });
  expect(list.some((drink) => drink.priceGbp === 0.8)).toBe(false);
  expect(list.find((drink) => drink.name === "Hot Chocolate")?.category).toBe("other");
});

it("keeps unusual coffee labels on the reviewed menu and serving", async () => {
  const links = [
    [menus[0], ["Cortado - Espresso with Milk", "Floater Coffee with Cream", "Floater Coffee with Cream and an Alcoholic Shot"]],
    [menus[1], ["Dirty Matcha Latte", "Iced Dirty Matcha Latte"]],
    [menus[3], ["Irish Coffee"]],
  ] as const;
  for (const [[id, day], names] of links) {
    const { rows } = await ukPriceBundleRowsFor(id);
    for (const name of names) {
      const row = rows.find((r) => r.observedAt === day && r.drinkLabel === name)!;
      expect(hasReviewedMenuName(row, name)).toBe(true);
      for (const change of [
        { venueId: menus[2][0] }, { observedAt: "2026-12-20" }, { servingSize: "Pint" },
        { sourceUrl: "https://example.com/menu" }, { menuOnly: undefined },
      ]) expect(hasReviewedMenuName({ ...row, ...change }, name)).toBe(false);
    }
  }
});
