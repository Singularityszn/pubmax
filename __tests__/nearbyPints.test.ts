import { describe, expect, it } from "vitest";

import { landingBudgets } from "@/lib/landingBudgetPubs";
import { nearbyPints } from "@/lib/nearbyPints";
import { londonNearbyPriceRows } from "@/lib/nearbyPricePack";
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

  it("keeps a sourced pint with no read day", () => {
    const undated = { ...base, id: "undated", cheapestPrice: 4.2 };
    delete undated.priceObservedAt;
    expect(nearbyPints([undated], origin)).toMatchObject([{ id: "undated", price: 4.2, source: "Pub menu", observedOn: null }]);
  });

  it("gives each landing budget the nearest pubs with a listed pint inside it", () => {
    const pubs: SlimVenue[] = [
      { ...base, id: "far", cheapestPrice: 3, lat: 51.53 },
      { ...base, id: "near-dear", cheapestPrice: 6.5 },
      { ...base, id: "retired", cheapestPrice: 4, retired: true },
      { ...base, id: "unsourced", cheapestPrice: 4, priceSource: undefined },
      { ...base, id: "mid", cheapestPrice: 5, lat: 51.52 },
    ];
    const shown = landingBudgets(pubs, origin).map(({ maxPrice, pubs: rows }) => [maxPrice, rows.map(({ id }) => id)]);
    expect(shown.at(0)).toEqual([5, ["mid", "far"]]);
    expect(shown.at(-1)).toEqual([7, ["near-dear", "mid", "far"]]);
  });

  it("leaves out bars and non-public venues from the phone landing pubs", () => {
    const pubs: SlimVenue[] = [
      { ...base, id: "pub", cheapestPrice: 4 },
      { ...base, id: "bar", kind: "bar", cheapestPrice: 3.5, lat: 51.511 },
      { ...base, id: "student", name: "The Three Tuns - LSE Student Union", cheapestPrice: 3, lat: 51.512 },
      { ...base, id: "restaurant", kind: "restaurant", cheapestPrice: 3.8, lat: 51.513 },
    ];
    const shown = landingBudgets(pubs, origin).map(({ pubs: rows }) => rows.map(({ id }) => id));
    expect(shown.at(-1)).toEqual(["pub"]);
  });

  it("shows only local comparable pints, with the cheapest first and its own evidence", () => {
    const rows = nearbyPints(venues, origin);
    expect(rows.map(({ id }) => id)).toEqual(["five", "seven", "two", "one"]);
    expect(rows[2]).toMatchObject({
      price: 4.5,
      drink: "Cask Ale",
      source: "Pub menu",
      observedOn: "2026-11-30",
      walkMinutes: 2,
    });
  });

  it("applies the same search and price cap to the rows passed to the map", () => {
    const rows = nearbyPints(venues.slice(0, 5), origin, { maxPrice: 5, query: "soho" });
    expect(rows.map(({ id }) => id)).toEqual(["five", "two"]);
    expect(nearbyPints(venues, origin, { query: "Old Street" })).toEqual([]);
  });

  it("keeps the same nearby answers when the pack omits unpriced, retired and non-pub venues", () => {
    const priced = { ...base, id: "priced", sourceName: "Crown Free House" };
    const full: SlimVenue[] = [
      { ...base, id: "unpriced", cheapestPrice: null },
      { ...base, id: "retired", retired: true, cheapestPrice: 1 },
      { ...base, id: "bar", kind: "bar", cheapestPrice: 2 },
      priced,
    ];
    const pack = londonNearbyPriceRows(full);

    expect(pack).toEqual([priced]);
    expect(nearbyPints(full, origin, { query: "free house", maxPrice: 6 })).toEqual([
      expect.objectContaining({ id: "priced", source: "Pub menu", observedOn: "2026-11-30" }),
    ]);
    expect(nearbyPints(pack, origin, { query: "free house", maxPrice: 6 })).toEqual(
      nearbyPints(full, origin, { query: "free house", maxPrice: 6 }),
    );
  });

  it.each([
    { scope: "walkable", start: 0.001, cheapestOffset: 0.008 },
    { scope: "widened", start: 0.01, cheapestOffset: 0.02 },
  ])("ranks the full $scope pool by price before taking six pubs", ({ start, cheapestOffset }) => {
    const nearer = Array.from({ length: 6 }, (_, index) => ({
      ...base,
      id: `near-${index}`,
      lat: origin.lat + start + index * 0.0003,
      cheapestPrice: 5,
    }));
    const pool = [
      ...nearer,
      { ...base, id: "cheapest", lat: origin.lat + cheapestOffset, cheapestPrice: 2.43 },
      { ...base, id: "outside", lat: origin.lat + 0.03, cheapestPrice: 1 },
    ];

    expect(nearbyPints(pool, origin).map(({ id }) => id))
      .toEqual(["cheapest", "near-0", "near-1", "near-2", "near-3", "near-4"]);
    expect(nearbyPints(pool.toReversed(), origin).map(({ id }) => id))
      .toEqual(["cheapest", "near-0", "near-1", "near-2", "near-3", "near-4"]);
  });

  it("keeps the walkable radius when a qualifying pint is already within it", () => {
    const farther = { ...base, id: "farther", lat: origin.lat + 0.02, cheapestPrice: 2.43 };
    expect(nearbyPints([base, farther], origin).map(({ id }) => id)).toEqual(["one"]);
  });
});
