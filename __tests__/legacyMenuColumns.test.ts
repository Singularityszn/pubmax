import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DrinkPricesSection, pintsOutsideMenu } from "@/app/pubs/[id]/DrinkPricesSection";
import DrinkMenu from "@/components/drinks/DrinkMenu";
import type { PubPintRow } from "@/lib/pubPintRows";
import { drinkFromPriceUpdate } from "@/lib/drinkPriceUpdates";
import { curatedVenuePriceUpdatesFor } from "@/lib/curatedVenuePriceUpdates.server";
import { combineVenueMenuUpdates, withoutEarlierMenuCopies } from "@/lib/menuPriceColumns";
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

  it("keeps the first price once on the public page, while retaining other sources and known pours", () => {
    const previous = { ...base, lane: "drink-price-update" as const, observedAt: "2026-11-15",
      servingSize: undefined, priceColumn: undefined };
    function view(row: UkPriceBundleRow) {
      return renderToStaticMarkup(createElement(DrinkPricesSection, { prices: { status: "ready", rows: [row, base, second] } }));
    }
    expect(view(previous).match(/£6\.00/g)).toHaveLength(1);
    for (const change of [
      { servingSize: "125ml" }, { sourceUrl: "https://example.org/wine" }, { observedAt: "2026-12-03" },
      { venueId: "pub-two" }, { category: "other" }, { drinkLabel: "Rioja Reserva" },
    ]) expect(view({ ...previous, ...change }).match(/£6\.00/g)).toHaveLength(2);
  });

  it("keeps the original price when the newer columns are incomplete or repeated", () => {
    const previous = { ...base, lane: "drink-price-update" as const, observedAt: "2026-11-15",
      servingSize: undefined, priceColumn: undefined };
    for (const rows of [[base], [base, second, second], [base, { ...second, priceColumn: 3 }]]) {
      expect(withoutEarlierMenuCopies([previous, ...rows])).toContain(previous);
    }
    expect(withoutEarlierMenuCopies([previous, second, base])).not.toContain(previous);
  });

  it("keeps the original rating key when a curated alias adds the same old quote again", () => {
    const columns = venueDisplayMenuUpdates([base, second]);
    const previous = { ...columns[0]!, venueKey: "address-key", observedAt: "2026-11-15", menuOnly: undefined,
      itemId: undefined, servingSize: undefined, priceColumn: undefined };
    const first = combineVenueMenuUpdates([previous, ...columns]);
    expect(first[0]?.venueKey).toBe(previous.venueKey);
    expect(combineVenueMenuUpdates([...first, { ...previous, venueKey: "pub-one" }])).toEqual(first);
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
