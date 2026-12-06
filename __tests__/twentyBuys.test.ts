import { describe, expect, it } from "vitest";

import { pubsToGeoJSON } from "@/components/map/canvas/geojson";
import type { VenueSignal } from "@/components/map/canvas/types";
import { twentyBuysCount, twentyBuysLabel, twentyBuysUnits } from "@/lib/twentyBuys";
import type { Venue } from "@/lib/venues";

describe("twentyBuysCount", () => {
  it("counts whole drinks £20 buys, in pence so a float never drops one", () => {
    expect(twentyBuysCount(4)).toBe(5);
    expect(twentyBuysCount(5)).toBe(4);
    expect(twentyBuysCount(6.3)).toBe(3);
    expect(twentyBuysCount(6.67)).toBe(2);
    expect(twentyBuysCount(2.5)).toBe(8);
    expect(twentyBuysCount(20)).toBe(1);
  });

  it("buys nothing it cannot pay for, and says nothing without a price", () => {
    expect(twentyBuysCount(21)).toBe(0);
    expect(twentyBuysCount(0)).toBeNull();
    expect(twentyBuysCount(Number.NaN)).toBeNull();
    expect(twentyBuysCount(null)).toBeNull();
  });
});

describe("twentyBuysLabel", () => {
  it("names the unit of the map's drink, one and many", () => {
    expect(twentyBuysUnits("beer")).toEqual(["pint", "pints"]);
    expect(twentyBuysUnits("wine")).toEqual(["glass", "glasses"]);
    expect(twentyBuysLabel(6, "beer")).toBe("6 pints");
    expect(twentyBuysLabel(1, "beer")).toBe("1 pint");
    expect(twentyBuysLabel(4, "wine")).toBe("4 glasses");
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
