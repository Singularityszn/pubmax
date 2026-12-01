import { describe, expect, it } from "vitest";

import { nearbyPints } from "@/lib/nearbyPints";
import type { SlimVenue } from "@/lib/venuesSlim";

const origin = { lat: 51.51, lng: -0.13 };
const base: SlimVenue = {
  ...origin,
  id: "one",
  name: "The Crown",
  borough: "Westminster",
  locality: "Soho",
  cheapestPrice: 5.4,
  cheapestPint: "Cask Ale",
  measure: "pint",
  priceSource: "Pub menu",
  priceObservedAt: "2026-11-30",
};
const now = Date.parse("2026-12-01T12:00:00Z");

describe("Nearby price results", () => {
  const venues = [
    base,
    { ...base, id: "two", name: "The Anchor", cheapestPrice: 4.5, lat: 51.5115 },
    { ...base, id: "three", cheapestPrice: 3, priceSource: undefined },
    { ...base, id: "four", cheapestPrice: 2, measure: "half pint" },
    { ...base, id: "five", cheapestPrice: 1, priceObservedAt: "2026-12-02" },
    { ...base, id: "six", cheapestPrice: 4, lat: 52.4 },
    { ...base, id: "seven", cheapestPrice: 1, priceObservedAt: "2026-01-01" },
  ];

  it("shows only local comparable pints, with the cheapest first and its own evidence", () => {
    const rows = nearbyPints(venues, origin, { now });
    expect(rows.map(({ id }) => id)).toEqual(["two", "one"]);
    expect(rows[0]).toMatchObject({
      price: 4.5,
      drink: "Cask Ale",
      source: "Pub menu",
      observedOn: "2026-11-30",
      walkMinutes: 2,
    });
  });

  it("applies the same search and price cap to the rows passed to the map", () => {
    const rows = nearbyPints(venues.slice(0, 5), origin, { maxPrice: 5, query: "soho", now });
    expect(rows.map(({ id }) => id)).toEqual(["two"]);
    expect(nearbyPints(venues, origin, { query: "Old Street", now })).toEqual([]);
  });
});
