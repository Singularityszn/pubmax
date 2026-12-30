import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { DrinkPricesSection } from "@/app/pubs/[id]/DrinkPricesSection";
import DrinkMenu from "@/components/drinks/DrinkMenu";
import { drinkFromPriceUpdate } from "@/lib/drinkPriceUpdates";
import { menuBasketItems } from "@/lib/menuBasket";
import { isRecordedPintPrice } from "@/lib/beerPintServing";
import { hasReviewedMenuName } from "@/lib/reviewedMenuNames";
import { venueMenuNote } from "@/lib/menuTerms";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { namedBundleMenuUpdates, venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";

const menu = "https://www.oldschoolhousestony.co.uk/our-menus";
const reading: UkPriceBundleRow = {
  venueId: "venue-uk-w488084613", name: "The Old Schoolhouse",
  lane: "site-harvest", standing: "listed", basis: null, sampleSize: null,
  sourceUrl: menu, publisher: "oldschoolhousestony.co.uk", observedAt: "2026-12-29T23:13:36.941Z",
  category: "coffee", drinkLabel: "Affogato", priceGbp: 6.5, servingSize: "Not stated", menuOnly: true,
};

it("shows the Old Schoolhouse Affogato only as an unsized menu choice and keeps mixers separate", () => {
  const coffee = reading;
  expect(venueDisplayMenuUpdates([coffee])).toMatchObject([
    { drinkName: "Affogato", priceGbp: 6.5, servingSize: "Not stated", menuOnly: true },
  ]);
  expect(namedBundleMenuUpdates([coffee])).toEqual([]);
  for (const change of [
    { venueId: "another-pub" }, { sourceUrl: menu + "/other" }, { servingSize: "Cup" },
    { menuOnly: undefined }, { priceColumn: 1 }, { category: "other" as const },
  ]) {
    expect(hasReviewedMenuName({ ...coffee, ...change }, "Affogato")).toBe(false);
  }
  expect(venueMenuNote(coffee.venueId)).toContain("Mixers cost £2 where required.");
});

it("shows the Old Schoolhouse d’A glasses and keeps their bottles out of comparisons", () => {
  for (const [label, small, large, bottle] of [["d’A Viognier", 7.05, 9.75, 27.5], ["d’A Malbec", 7.3, 10.1, 28.5]] as const) {
    const wine = { ...reading, category: "wine" as const, drinkLabel: label, priceGbp: bottle, servingSize: "Bottle" };
    const glasses = [
      { ...wine, menuOnly: undefined, servingSize: "175ml", priceGbp: small },
      { ...wine, menuOnly: undefined, servingSize: "250ml", priceGbp: large },
    ];
    const rows = [...glasses, wine];
    expect(hasReviewedMenuName({ ...wine, priceColumn: 1 }, label)).toBe(false);
    expect(venueDisplayMenuUpdates(rows).map((item) => [item.drinkName, item.servingSize, item.priceGbp]))
      .toEqual([[label, "175ml", small], [label, "250ml", large], [label, "Bottle", bottle]]);
    expect(namedBundleMenuUpdates(rows).map((item) => item.servingSize)).toEqual(["175ml", "250ml"]);
    expect(venueDisplayMenuUpdates([
      { ...wine, venueId: "another-pub" }, { ...wine, sourceUrl: menu + "/other" },
      { ...wine, servingSize: "125ml", menuOnly: undefined },
    ])).toEqual([]);
  }
});

it("distinguishes the 0.5% Lucky Saint from zero options without assuming a pint", () => {
  const low = { ...reading, category: "alcohol-free", drinkLabel: "Lucky Saint", priceGbp: 5.1, abv: 0.5 };
  const zero = { ...low, drinkLabel: "Guinness 0.0", abv: 0, priceGbp: 3.75 };
  const drinks = venueDisplayMenuUpdates([low, zero]).map((row) => drinkFromPriceUpdate(row));
  expect(namedBundleMenuUpdates([low])).toEqual([]);
  expect(isRecordedPintPrice(low)).toBe(false);
  const page = renderToStaticMarkup(createElement(DrinkPricesSection, { prices: { status: "ready", rows: [low, zero] } }));
  const sheet = renderToStaticMarkup(createElement(DrinkMenu, { drinks, venueId: low.venueId }));
  expect(page).toContain("Lucky Saint 0.5%");
  const duplicate = { ...drinks[0]!, name: "Lucky Saint 0.5%" };
  expect(menuBasketItems(low.venueId, [], [duplicate])[0]?.name).toBe("Lucky Saint 0.5%");
  expect(page).toContain(">Guinness 0.0<");
  expect(sheet).toContain("Low and no alcohol");
  expect(sheet.match(/0[.]5%/g)).toHaveLength(1);
  expect(menuBasketItems(low.venueId, [], drinks)).toMatchObject([
    { name: "Lucky Saint 0.5%", serving: "Not stated", unitPence: 510 },
    { name: "Guinness 0.0", serving: "Not stated", unitPence: 375 },
  ]);
});
