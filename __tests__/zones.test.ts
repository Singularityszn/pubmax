import { describe, expect, it } from "vitest";

import {
  computeZonePintIndex,
  median,
  venueMatchesZone,
  type ZonePricedVenue,
} from "@/lib/zones";
import { zonePintIndexFromSlimPayload } from "@/lib/zonePriceEstimate";

describe("median", () => {
  it("averages the two middle values for even counts", () => {
    expect(median([1, 2, 3, 4])).toBe(2.5);
  });
});

describe("venueMatchesZone", () => {
  it("never matches an unknown-zone venue against a concrete zone", () => {
    expect(venueMatchesZone(null, 3)).toBe(false);
    expect(venueMatchesZone(undefined, 1)).toBe(false);
  });
});

describe("computeZonePintIndex", () => {
  // Build a zone with n priced venues at a given price plus optional extras.
  function pricedVenues(zone: number, prices: number[]): ZonePricedVenue[] {
    return prices.map((cheapestPrice) => ({ zone, cheapestPrice }));
  }

  it("gates a zone with fewer than MIN_PRICED_VENUES priced venues", () => {
    const venues = pricedVenues(1, [6, 6.2, 6.4]); // only 3 < 10
    const index = computeZonePintIndex(venues);
    const zone1 = index.rows.find((r) => r.zone === 1)!;
    expect(zone1.pricedCount).toBe(3);
    expect(zone1.enough).toBe(false);
    expect(zone1.medianGbp).toBeNull();
    expect(index.ranked).toHaveLength(0);
    expect(index.taxGbp).toBeNull();
  });

  it("computes the zone tax between the dearest and cheapest publishable zones", () => {
    // Zone 1: median 7.00; Zone 3: median 5.00 → tax 2.00.
    const zone1 = pricedVenues(1, Array.from({ length: 10 }, () => 7));
    const zone3 = pricedVenues(3, Array.from({ length: 10 }, () => 5));
    const index = computeZonePintIndex([...zone1, ...zone3]);
    expect(index.dearest?.zone).toBe(1);
    expect(index.cheapest?.zone).toBe(3);
    expect(index.taxGbp).toBe(2);
    // ranked is cheapest → dearest.
    expect(index.ranked.map((r) => r.zone)).toEqual([3, 1]);
  });

  it("counts ten chain pubs as one independent in the zone median", () => {
    const independents = pricedVenues(2, Array.from({ length: 10 }, () => 6));
    const chains = pricedVenues(2, Array.from({ length: 20 }, () => 3)).map((venue) => ({ ...venue, chain: true }));
    const zone2 = computeZonePintIndex([...independents, ...chains]).rows.find((r) => r.zone === 2)!;
    expect(zone2.pricedCount).toBe(30);
    expect(zone2.medianGbp).toBe(6);
  });

  it("excludes non-pub anchors from pint medians", () => {
    const pubs = pricedVenues(1, Array.from({ length: 10 }, () => 6));
    const index = computeZonePintIndex([
      ...pubs,
      { zone: 1, cheapestPrice: 25, kind: "bar" },
      { zone: 1, cheapestPrice: 12, kind: "food" },
    ]);
    const zone1 = index.rows.find((row) => row.zone === 1)!;
    expect(zone1.pricedCount).toBe(10);
    expect(zone1.medianGbp).toBe(6);
  });

  it("never lets a Cheapest Pint listing set a published zone median", () => {
    const menuPrices = [5, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9];
    const row = (cheapestPrice: number, priceSource: string) => ({
      zone: 3, cheapestPrice, priceSource, cheapestPint: "Carlsberg", measure: "pint",
    });
    const ownMenus = menuPrices.map((price) => row(price, "Pint Prices"));
    const listings = [row(2.49, "Cheapest Pint"), row(2.49, "Cheapest Pint")];
    const computedAt = "2026-12-01T00:00:00.000Z";
    const withListings = zonePintIndexFromSlimPayload({ rows: [...ownMenus, ...listings] }, computedAt);
    const withoutListings = zonePintIndexFromSlimPayload({ rows: ownMenus }, computedAt);
    const zone3 = withListings.rows.find((entry) => entry.zone === 3)!;
    // The oracle is the median of the ten pubs' own menu prices, £5.00 to £5.90.
    expect(zone3).toEqual({ zone: 3, pricedCount: 10, enough: true, medianGbp: 5.45 });
    expect(withListings.rows).toEqual(withoutListings.rows);
  });
});
