import type { ConciergeVenue } from "@/lib/concierge/rank";

export function venue(overrides: Partial<ConciergeVenue> & { id: string; name: string }): ConciergeVenue {
  return {
    area: "Camden",
    lat: 51.5,
    lng: -0.13,
    cheapestPrice: 5,
    priceSource: "Pub menu",
    priceObservedAt: "2026-01-01",
    amenities: {
      beerGarden: false,
      cocktails: false,
      food: false,
      liveSports: false,
      liveMusic: false,
    },
    nearWater: false,
    hasStory: false,
    canonical: true,
    ...overrides,
  };
}
