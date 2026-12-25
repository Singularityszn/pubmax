import { describe, expect, it } from "vitest";

import { pubsToGeoJSON } from "@/lib/mapGeoJson";
import type { VenueSignal } from "@/lib/venueSignal";
import { twentyBuysUnits } from "@/lib/twentyBuys";
import type { Venue } from "@/lib/venues";

describe("twentyBuysUnits", () => {
  it("names the unit of the map's drink, one and many", () => {
    expect(twentyBuysUnits("beer")).toEqual(["pint", "pints"]);
    expect(twentyBuysUnits("wine")).toEqual(["glass", "glasses"]);
  });
});

// The lens restates a pin's figure as a count, so the figure it reads must be
// the one the tag prints and never a model, a seed or an anchor.
describe("pubsToGeoJSON figureGbp (the number the lens counts)", () => {
  const venue = (overrides: Partial<Venue>) => ({
    id: "v", name: "The Test Arms", latitude: 51.5, longitude: -0.1, primaryBorough: "Southwark",
    visibleBoroughs: [], prices: [], cheapestPrice: null, latestContributorPrice: null, latestContributorAt: null,
    amenities: {}, curation: {}, ...overrides,
  }) as Venue;
  const propsOf = (v: Venue, signals = new Map<string, VenueSignal>(), lensPrices: Parameters<typeof pubsToGeoJSON>[6] = null) =>
    pubsToGeoJSON([v], signals, null, null, null, null, lensPrices).features[0]?.properties ?? {};

  it("is the price the pin prints", () => {
    expect(propsOf(venue({ id: "priced", cheapestPrice: 5.4 })).figureGbp).toBe(5.4);
  });

  it("is absent for a silent pub, a demo seed and an anchor", () => {
    const seeded = new Map<string, VenueSignal>([["seeded", { hasPintDrops: true, latestContributorPrice: null, latestDemoPrice: 5.2 }]]);
    expect("figureGbp" in propsOf(venue({ id: "silent" }))).toBe(false);
    expect("figureGbp" in propsOf(venue({ id: "seeded" }), seeded)).toBe(false);
    expect("figureGbp" in propsOf(venue({ id: "bar", kind: "bar", cheapestPrice: 25 }))).toBe(false);
  });

  it("is the drink lens's own price while a drink owns the map", () => {
    const lensPrices = new Map([["wine", { venueId: "wine", category: "wine" as const, categoryLabel: "Wine", priceGbp: 7.5, source: "community" as const }]]);
    expect(propsOf(venue({ id: "wine", cheapestPrice: 5.4 }), undefined, lensPrices).figureGbp).toBe(7.5);
    expect("figureGbp" in propsOf(venue({ id: "other", cheapestPrice: 5.4 }), undefined, lensPrices)).toBe(false);
  });
});
