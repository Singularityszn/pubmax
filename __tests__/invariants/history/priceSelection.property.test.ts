import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import type { VenuePrice } from "@/lib/venues";

import { check } from "./support";

// CLASS: price selection. One pub holds several readings of one drink. The price
// shown is the newest reading, a reading never wins because it is cheaper, and
// the answer does not depend on the order of the rows.

const DAYS = Array.from({ length: 12 }, (_, index) => `2026-${String(index + 1).padStart(2, "0")}-05`).slice(6, 12);
const day = fc.constantFrom(...DAYS);
const pence = fc.integer({ min: 250, max: 990 });

type Reading = { day: string; pence: number };
const readings = fc.array(fc.record({ day, pence }), { minLength: 2, maxLength: 6 });
const sameDayReadings = fc.tuple(day, fc.uniqueArray(pence, { minLength: 2, maxLength: 5 }))
  .map(([sharedDay, prices]) => prices.map((price): Reading => ({ day: sharedDay, pence: price })));

function wineRow(reading: Reading, index: number): UkPriceBundleRow {
  return {
    venueId: "venue-uk-history",
    name: "The History Arms",
    category: "wine",
    priceGbp: reading.pence / 100,
    lane: "site-harvest",
    standing: "listed",
    sourceUrl: `https://history-arms.example/menu-${index}`,
    publisher: null,
    observedAt: `${reading.day}T12:00:00.000Z`,
    basis: null,
    sampleSize: null,
  };
}

function pintRow(name: string, reading: Reading, index: number): VenuePrice {
  return {
    app_price_id: `history-${index}`,
    pub_name: "The History Arms",
    pint_name: name,
    price_gbp: reading.pence / 100,
    price_text: `£${(reading.pence / 100).toFixed(2)}`,
    address: "1 History Street",
    latitude: 51.5,
    longitude: -0.1,
    scraped_at_values: reading.day,
    has_individual_pub_page_row: true,
    pub_url: "",
    website: "",
  } as VenuePrice;
}

const newestDay = (rows: readonly Reading[]) => rows.map((row) => row.day).sort().at(-1) as string;

describe("history: price selection", () => {
  it("a listed price comes from the newest reading", async () => {
    const { bundlePricesForCategory } = await import("@/lib/ukPriceBundle");
    await check(fc.property(readings, (rows) => {
      const listed = bundlePricesForCategory(rows.map(wineRow), "wine").listed;
      expect(listed?.observedAt.slice(0, 10)).toBe(newestDay(rows));
    }));
  });

  it("a same-day reading never wins because it is cheaper", async () => {
    const { bundlePricesForCategory } = await import("@/lib/ukPriceBundle");
    await check(fc.property(sameDayReadings, (rows) => {
      const listed = bundlePricesForCategory(rows.map(wineRow), "wine").listed;
      expect(Math.round((listed?.priceGbp ?? 0) * 100)).toBe(Math.max(...rows.map((row) => row.pence)));
    }));
  });

  it("the strongest price does not depend on the order of the rows", async () => {
    const { strongestBundleRow } = await import("@/lib/ukPriceBundle");
    const shuffled = readings.chain((rows) =>
      fc.tuple(fc.constant(rows.map(wineRow)), fc.shuffledSubarray(rows.map(wineRow), { minLength: rows.length })));
    await check(fc.property(shuffled, ([rows, reordered]) => {
      const first = strongestBundleRow(rows);
      const second = strongestBundleRow(reordered);
      expect({ standing: second.standing, priceGbp: second.priceGbp, asOf: second.asOf })
        .toEqual({ standing: first.standing, priceGbp: first.priceGbp, asOf: first.asOf });
    }));
  });

  it("a pub's pint list shows the newest price of each beer", async () => {
    const { pubPintRows } = await import("@/lib/pubPintRows");
    const twoDays = fc.uniqueArray(fc.record({ day, pence }), { minLength: 2, maxLength: 5, selector: (row) => row.day });
    await check(fc.property(twoDays, (rows) => {
      const list = pubPintRows(rows.map((row, index) => pintRow("Harvest Best Bitter", row, index)));
      const newest = rows.find((row) => row.day === newestDay(rows)) as Reading;
      expect(list.map((row) => Math.round(row.price * 100))).toEqual([newest.pence]);
    }));
  });

  it("a pub's menu lists each beer once", async () => {
    const { venueMenuForInspector } = await import("@/lib/venueMenu");
    const beer = fc.constantFrom("Harvest Best Bitter", "harvest best  bitter", "Mill Lane Lager");
    const menuRows = fc.array(fc.record({ beer, day, pence }), { minLength: 1, maxLength: 6 });
    await check(fc.property(menuRows, (rows) => {
      const menu = venueMenuForInspector({
        id: "venue-history",
        prices: rows.map((row, index) => pintRow(row.beer, row, index)),
      });
      const normalize = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");
      const expected = new Set(rows.map((row) => normalize(row.beer)));
      const beers = menu.filter((drink) => drink.category === "beer").map((drink) => normalize(drink.name));
      expect(beers.sort()).toEqual([...expected].sort());
    }));
  });
});
