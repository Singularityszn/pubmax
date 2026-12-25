import { describe, expect, it } from "vitest";

import type { ConciergeVenue } from "@/lib/concierge/rank";
import {
  buildVenueClaim,
  tallyLensMatches,
  PINT_CEILING_GBP,
} from "@/lib/tonightConditions";

// Piccadilly-ish centre so nearby-venue maths is realistic.
const CENTRE: [number, number] = [-0.134, 51.511];

type VenueOverrides = Omit<Partial<ConciergeVenue>, "amenities"> & {
  amenities?: Partial<ConciergeVenue["amenities"]>;
};

function venue(overrides: VenueOverrides = {}): ConciergeVenue {
  return {
    id: overrides.id ?? "v1",
    name: overrides.name ?? "The Test Tavern",
    area: "Soho",
    lat: overrides.lat ?? 51.512,
    lng: overrides.lng ?? -0.135,
    cheapestPrice: overrides.cheapestPrice ?? null,
    priceSource: "Pub menu",
    priceObservedAt: "2026-01-01",
    amenities: {
      beerGarden: false,
      cocktails: false,
      food: false,
      liveSports: false,
      liveMusic: false,
      ...overrides.amenities,
    },
    nearWater: overrides.nearWater ?? false,
    hasStory: false,
    canonical: true,
    ...(overrides.searchText ? { searchText: overrides.searchText } : {}),
  };
}

describe("tallyLensMatches", () => {
  it("counts nearby lens matches and the subset with a pint under the ceiling", () => {
    const venues: ConciergeVenue[] = [
      venue({ id: "a", amenities: { beerGarden: true }, cheapestPrice: 5.2 }),
      venue({ id: "b", amenities: { beerGarden: true }, cheapestPrice: 5.9 }),
      venue({ id: "c", amenities: { beerGarden: true }, cheapestPrice: 7.5 }),
      venue({ id: "d", amenities: { beerGarden: true }, cheapestPrice: null }),
      venue({ id: "e", amenities: { beerGarden: false }, cheapestPrice: 4 }),
    ];
    const tally = tallyLensMatches(venues, "beer-garden", CENTRE);
    expect(tally).toEqual({ count: 4, underCeiling: 2 });
  });

  it("treats a pint exactly at the ceiling as not under it", () => {
    const venues = [venue({ amenities: { beerGarden: true }, cheapestPrice: PINT_CEILING_GBP })];
    expect(tallyLensMatches(venues, "beer-garden", CENTRE)).toEqual({ count: 1, underCeiling: 0 });
  });
});

describe("buildVenueClaim", () => {
  it("pluralises honestly at one", () => {
    expect(buildVenueClaim("beer-garden", { count: 1, underCeiling: 1 })).toBe(
      "1 garden near you with a pint under 6 quid",
    );
    expect(buildVenueClaim("riverside", { count: 1, underCeiling: 0 })).toBe("1 riverside pub near you");
    expect(buildVenueClaim("riverside", { count: 2, underCeiling: 0 })).toBe("2 riverside pubs near you");
  });
});
