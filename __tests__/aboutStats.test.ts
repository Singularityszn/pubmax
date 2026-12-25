import { describe, it, expect } from "vitest";

import {
  computeAboutStats,
} from "@/lib/aboutStats";
import type { VenuePrice } from "@/lib/venues";

// computeAboutStats only reads pub_name/address/latitude/longitude (for the
// same grouping the map uses), price_gbp, and primary_borough — so a partial
// cast keeps fixtures readable without spelling out every VenuePrice field.
function row(over: Partial<VenuePrice>): VenuePrice {
  return {
    pub_name: "The Test Arms",
    address: "1 Test St",
    latitude: 51.5,
    longitude: -0.1,
    price_gbp: 5,
    primary_borough: "Camden",
    ...over,
  } as unknown as VenuePrice;
}

describe("computeAboutStats", () => {
  it("derives cheapest / dearest / average from positive numeric prices only", () => {
    const rows = [
      row({ pub_name: "A", address: "1", price_gbp: 4 }),
      row({ pub_name: "B", address: "2", price_gbp: 6 }),
      row({ pub_name: "C", address: "3", price_gbp: 8 }),
      // Ignored: null / zero / negative are not observations.
      row({ pub_name: "D", address: "4", price_gbp: null }),
      row({ pub_name: "E", address: "5", price_gbp: 0 }),
      row({ pub_name: "F", address: "6", price_gbp: -1 }),
    ];
    const s = computeAboutStats(rows, { historicPubsCited: 0, citiesCovered: 0 });
    expect(s.cheapestPint).toBe(4);
    expect(s.dearestPint).toBe(8);
    expect(s.averagePint).toBe(6);
    expect(s.pintPricesObserved).toBe(3);
    // Venues with only null/zero/negative readings never count as tracked.
    expect(s.pubsTracked).toBe(3);
  });

  it("averages each pub's cheapest pint once, the landing's cohort, not every reading", () => {
    // Site review, 18 Oct 2026: /about averaged every reading (£5.72) while the
    // landing averaged each pub's cheapest pint (£5.54). A pub with a dear
    // second pint must not pull the figure up.
    const rows = [
      row({ pub_name: "A", address: "1", price_gbp: 4 }),
      row({ pub_name: "A", address: "1", price_gbp: 9 }),
      row({ pub_name: "B", address: "2", price_gbp: 6 }),
    ];
    const s = computeAboutStats(rows, { historicPubsCited: 0, citiesCovered: 0 });
    expect(s.pubsTracked).toBe(2);
    expect(s.pintPricesObserved).toBe(3);
    expect(s.averagePint).toBe(5);
  });

  it("passes through historic + city counts and never returns negatives", () => {
    const s = computeAboutStats([], { historicPubsCited: -5, citiesCovered: 9 });
    expect(s.historicPubsCited).toBe(0);
    expect(s.citiesCovered).toBe(9);
    expect(s.pubsTracked).toBe(0);
    expect(s.cheapestPint).toBeNull();
    expect(s.averagePint).toBeNull();
  });
});
