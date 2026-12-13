import type { ConciergeVenue } from "@/lib/concierge/rank";

/** "Camden" means Camden Town, so a pub a Camden ask answers with stands there. */
export const CAMDEN_TOWN = { lat: 51.539, lng: -0.143 };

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
