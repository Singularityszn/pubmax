import { describe, expect, it, vi } from "vitest";

import type { DrinkPriceUpdate } from "@/lib/drinkPriceUpdates";
import { buildListedAlcoholFreeRows, loadListedAlcoholFreeRows } from "@/lib/listedAlcoholFree.server";
import * as landing from "@/lib/pintPriceLandingDataset.server";
import * as updates from "@/lib/priceUpdates.server";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import * as prices from "@/lib/ukPriceBundle.server";
import type { Venue, VenuePrice } from "@/lib/venues";

describe("listed alcohol-free prices", () => {
  const priceRow = {
    pub_name: "The Crown",
    address: "1 High St",
    latitude: 51.5,
    longitude: -0.12,
    pint_name: "Lager",
    price_gbp: 5,
  } as unknown as VenuePrice;
  const venue = {
    id: "venue-crown",
    name: "The Crown",
    kind: "pub",
    prices: [priceRow],
  } as unknown as Venue;

  function bundle(row: Partial<UkPriceBundleRow>): UkPriceBundleRow {
    return {
      venueId: "venue-crown",
      name: "The Crown",
      category: "alcohol-free",
      priceGbp: 6,
      lane: "site-harvest",
      standing: "listed",
      sourceUrl: "https://www.thecrown.co.uk/drinks",
      publisher: null,
      observedAt: "2026-10-17T12:00:00.000Z",
      basis: null,
      sampleSize: null,
      ...row,
    };
  }

  it("retries a failed Dry round read instead of keeping missing or partial coverage", async () => {
    const listed = bundle({ drinkLabel: "Lucky Saint", servingSize: "bottle" });
    try {
      vi.spyOn(landing, "loadPintPriceLandingVenues").mockResolvedValueOnce([]).mockResolvedValue([venue]);
      vi.spyOn(updates, "readAllDrinkPriceUpdates").mockResolvedValueOnce([]).mockResolvedValueOnce(null).mockResolvedValue([]);
      vi.spyOn(prices, "ukPriceBundleRowsByVenue").mockResolvedValue({
        status: "ready", byVenue: new Map([[venue.id, [listed]]]),
      });
      expect(await loadListedAlcoholFreeRows()).toBeNull();
      expect(await loadListedAlcoholFreeRows()).toBeNull();
      expect(await loadListedAlcoholFreeRows()).toEqual([
        [venue.id, 6, "2026-10-17", "thecrown.co.uk", "Lucky Saint", "bottle"],
      ]);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("keeps the cheapest listed row per measure, with its publisher, day and stated size", () => {
    const rows = buildListedAlcoholFreeRows([venue], [], new Map([["venue-crown", [
      bundle({ drinkLabel: "Lucky Saint", priceGbp: 6.5, servingSize: "pint" }),
      bundle({ drinkLabel: "Guinness 0.0", priceGbp: 5.8, servingSize: "pint" }),
      bundle({ drinkLabel: "Virgin Mary", priceGbp: 5.1 }),
      bundle({ category: "coffee", drinkLabel: "Latte", priceGbp: 2 }),
      bundle({ drinkLabel: "Lucky Saint", priceGbp: 3, lane: "estimate", standing: "estimate" }),
    ]]]));
    expect(rows).toEqual([
      ["venue-crown", 5.8, "2026-10-17", "thecrown.co.uk", "Guinness 0.0", "pint"],
      ["venue-crown", 5.1, "2026-10-17", "thecrown.co.uk", "Virgin Mary", null],
    ]);
  });

  it("never lets an estimate or a demo row into the list", () => {
    const demo = {
      venueKey: "x",
      drinkName: "Lucky Saint",
      category: "alcohol-free",
      priceGbp: 1,
      source: { label: "Demo", url: "https://example.com", licence: "demo" },
      observedAt: "2026-10-01T00:00:00.000Z",
      lane: "demo",
    } as DrinkPriceUpdate;
    const rows = buildListedAlcoholFreeRows([venue], [demo], new Map([["venue-crown", [
      bundle({ drinkLabel: "Lucky Saint", priceGbp: 0.5, lane: "estimate", standing: "estimate" }),
    ]]]));
    expect(rows).toEqual([]);
  });

  it("lists a drink once when the reviewed publish and the menu read state the same price", () => {
    const reviewed = {
      venueKey: "the crown|1 high st|51.50000|-0.12000",
      drinkName: "0% Mojito",
      category: "alcohol-free",
      priceGbp: 11,
      source: { label: "The Crown", url: "https://www.thecrown.co.uk/drinks", licence: "Published menu price facts" },
      observedAt: "2026-10-16T12:00:00.000Z",
      lane: "publisher",
    } as DrinkPriceUpdate;
    const unsized = (drinkName: string, priceGbp: number) =>
      ({ ...reviewed, drinkName, priceGbp }) as DrinkPriceUpdate;
    const rows = buildListedAlcoholFreeRows([venue], [
      reviewed,
      unsized("Chardonnay 0%", 31),
      unsized("Malbec 0%", 9.7),
      unsized("Pinot Noir 0%", 30),
    ], new Map([["venue-crown", [
      bundle({ drinkLabel: "0% Mojito", priceGbp: 11 }),
      bundle({ drinkLabel: "Lucky Saint", priceGbp: 5.3 }),
      bundle({ drinkLabel: "Lucky Saint", priceGbp: 6.7 }),
      bundle({ drinkLabel: "Chardonnay 0%", priceGbp: 31, servingSize: "bottle" }),
      bundle({ drinkLabel: "Malbec 0%", priceGbp: 9.7, servingSize: "175ml" }),
      bundle({ drinkLabel: "Pinot Noir 0%", priceGbp: 52, servingSize: "bottle" }),
    ]]]));
    expect(rows.map((row) => [row[4], row[1], row[5]])).toEqual([
      ["Malbec 0%", 9.7, "175ml"],
      ["0% Mojito", 11, null],
      ["Malbec 0%", 9.7, null],
      ["Pinot Noir 0%", 30, null],
      ["Lucky Saint", 5.3, null],
      ["Lucky Saint", 6.7, null],
      ["Chardonnay 0%", 31, "bottle"],
      ["Pinot Noir 0%", 52, "bottle"],
    ]);
  });
});
