import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DrinkPricesSection, pintsOutsideMenu } from "@/app/pubs/[id]/DrinkPricesSection";
import DrinkMenu from "@/components/drinks/DrinkMenu";
import type { PubPintRow } from "@/lib/pubPintRows";
import { drinkFromPriceUpdate } from "@/lib/drinkPriceUpdates";
import { menuBasketItems } from "@/lib/menuBasket";
import { curatedVenuePriceUpdatesFor } from "@/lib/curatedVenuePriceUpdates.server";
import { allDrinkPriceUpdates, venuePriceUpdatesFor } from "@/lib/priceUpdates.server";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { namedBundleMenuUpdates, venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";

const base: UkPriceBundleRow = {
  venueId: "pub-one", name: "Example", sourceUrl: "https://example.org/menu", publisher: "example.org",
  standing: "listed", lane: "site-harvest", observedAt: "2026-12-01T12:00:00Z", basis: null, sampleSize: null,
  category: "wine", drinkLabel: "Rioja", servingSize: "unknown", priceGbp: 6, priceColumn: 1,
};
const second = { ...base, priceColumn: 2, priceGbp: 8.25 };

describe("PinPint menu servings", () => {
  const listing: UkPriceBundleRow = {
    ...base, lane: "listing-site", publisher: "PinPint", menuOnly: true, priceColumn: undefined,
    venueId: "venue-uk-w104112035", servingSize: "Not stated", category: "beer", drinkLabel: "Guinness",
    sourceUrl: "https://pinpint.io/pint-prices/pub/slatterys-freehouse-london-osmw104112035/",
  };

  it.each([["beer", "Guinness"], ["other", "Thatchers Blood Orange"]])(
    "marks the default pint on both menus for %s %s and keeps the source measure", (category, drinkLabel) => {
      const row = { ...listing, category, drinkLabel };
      const drinks = venueDisplayMenuUpdates([row]).map((update) => drinkFromPriceUpdate(update));
      const menu = renderToStaticMarkup(createElement(DrinkMenu, {
        venueId: row.venueId, venueName: "Slattery's Freehouse", venueKind: "pub", drinks,
      }));
      const page = renderToStaticMarkup(createElement(DrinkPricesSection, { prices: { status: "ready", rows: [row] } }));
      for (const html of [page, menu]) {
        expect(html).toContain(drinkLabel);
        expect(html).toContain(">Pint (assumed)<");
      }
      expect(menuBasketItems(row.venueId, [], drinks)).toMatchObject([
        { serving: "Pint, assumed", unitPence: 600 },
      ]);
      expect(row.servingSize).toBe("Not stated");
      expect(namedBundleMenuUpdates([row])).toEqual([]);
    },
  );

  it("keeps other servings and publishers outside the PinPint default", () => {
    for (const change of [
      { drinkLabel: "Guinness 330ml" }, { drinkLabel: "Guinness half pint" }, { drinkLabel: "Half Guinness" },
      { drinkLabel: "Guinness can" }, { servingSize: "Bottle" }, { servingSize: "Pint" }, { publisher: "Another" },
      { drinkLabel: "Thatchers Gold bottle", category: "other" }, { drinkLabel: "Rioja", category: "wine" },
    ]) {
      const row = { ...listing, ...change };
      const page = renderToStaticMarkup(createElement(DrinkPricesSection, { prices: { status: "ready", rows: [row] } }));
      expect(page).not.toContain("(assumed)");
    }
  });
});

describe("operator menus recorded before the menu-only flag", () => {
  it("restores related amounts together without exporting them to comparisons", () => {
    expect(namedBundleMenuUpdates([base, second])).toEqual([]);
    const lines = venueDisplayMenuUpdates([base, second]);
    expect(lines.map((line) => [line.priceGbp, line.priceColumn, line.menuOnly])).toEqual([[6, 1, true], [8.25, 2, true]]);
    expect(base.menuOnly).toBeUndefined();
  });

  it("cannot complete a column with another menu, date, drink, venue or publisher", () => {
    for (const change of [
      { sourceUrl: "https://example.org/another" }, { observedAt: "2026-12-02" }, { venueId: "pub-two" },
      { category: "other" }, { drinkLabel: "Rioja Reserva" }, { publisher: "other" }, { priceColumn: 3 },
      { lane: "listing-site" as const }, { servingSize: "250ml" },
    ]) expect(venueDisplayMenuUpdates([base, { ...second, ...change }])).toEqual([]);
    expect(venueDisplayMenuUpdates([base, second, second])).toEqual([]);
  });

  it("distinguishes a default pint from another price reported for the same beer", () => {
    const beer = { ...base, category: "beer", drinkLabel: "Cruzcampo", priceColumn: undefined, priceGbp: 6.5 };
    const drinks = venueDisplayMenuUpdates([beer]).map((update) => drinkFromPriceUpdate(update));
    const menu = renderToStaticMarkup(createElement(DrinkMenu, {
      venueId: beer.venueId, venueName: "The Example", venueKind: "pub", drinks,
    }));
    const page = renderToStaticMarkup(createElement(DrinkPricesSection, { prices: { status: "ready", rows: [beer] } }));
    for (const html of [page, menu]) {
      expect(html).toContain("£6.50");
      expect(html).toContain(">pint (assumed)<");
    }
    const reported: PubPintRow = { name: "CRUZCAMPO", price: 6.2, receipt: { observedOn: "2026-11-01", publisher: null } };
    expect(pintsOutsideMenu([beer], [reported])).toEqual([reported]);
    expect(pintsOutsideMenu([beer], [{ ...reported, price: 6.5 }])).toEqual([]);
    expect(pintsOutsideMenu([{ ...beer, servingSize: "Pint" }], [reported])).toEqual([]);
    for (const change of [{ priceColumn: 1 }, { servingSize: "Bottle or can" }, { servingSize: "half pint" }]) {
      expect(pintsOutsideMenu([{ ...beer, ...change }], [{ ...reported, price: 6.5 }])).toHaveLength(1);
    }
  });

  it("keeps the Punch and Judy bottle and the original rating key with three amounts and no guessed glass sizes", async () => {
    const venue = "venue-11bllvc";
    const name = "Organic Pinot Grigio, Riff, Italy";
    const ownerKey = "punch & judy|40 the market, wc2e 8rf|51.51210|-0.12297";
    const earlier = (await allDrinkPriceUpdates()).find((row) => row.venueKey === ownerKey && row.drinkName === name);
    expect(earlier?.priceGbp).toBe(7.2);
    const updates = (await venuePriceUpdatesFor([ownerKey, venue]))?.drink.filter((row) => row.drinkName === name) ?? [];
    expect(updates).toHaveLength(4);
    const first = updates.find((row) => row.priceColumn === 1);
    expect(first).toMatchObject({ menuOnly: true, priceGbp: 7.2 });
    expect(drinkFromPriceUpdate(first!).id).toBe(drinkFromPriceUpdate(earlier!).id);
    expect(updates.filter((row) => row.priceColumn).every((row) => row.menuOnly)).toBe(true);
    expect(updates.some((row) => row.priceGbp === 34 && row.servingSize === "bottle")).toBe(true);
    const reviewed = await curatedVenuePriceUpdatesFor({ id: venue, prices: [] });
    const aliases = reviewed?.drink.filter((row) => row.drinkName === name) ?? [];
    expect(aliases).toHaveLength(4);
    expect(aliases.filter((row) => row.priceGbp === 7.2)).toHaveLength(1);
    const priceRows = (await ukPriceBundleRowsByVenue()).byVenue.get(venue) ?? [];
    expect(namedBundleMenuUpdates(priceRows).some((row) => row.priceColumn)).toBe(false);
  });
});
