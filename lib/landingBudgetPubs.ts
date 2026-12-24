import { comparablePint } from "@/lib/comparablePint.mjs";
import { haversineKm } from "@/lib/haversine";
import type { NearbyOrigin } from "@/lib/nearbyPints";
import { hasPintPriceCap } from "@/lib/pintPriceCapValue";
import { isPublicRankablePub } from "@/lib/venueKindFilters";
import { PINT_PRICE_CAPS_ASCENDING } from "@/lib/pintPriceCaps";
import type { SlimVenue } from "@/lib/venuesSlim";

type LandingBudgetPub = NearbyOrigin & { id: string; name: string; borough: string; priceGbp: number };
export type LandingBudget = { maxPrice: number; pubs: LandingBudgetPub[] };

const PUBS_PER_BUDGET = 3;

/**
 * The phone landing's pubs: for each budget the map offers, the nearest pubs with a
 * listed pint inside it. Nearest and not cheapest, or every budget shows the same pubs.
 */
export function landingBudgets(venues: readonly SlimVenue[], origin: NearbyOrigin): LandingBudget[] {
  const priced = venues.flatMap((venue) => {
    const priceGbp = comparablePint(venue);
    if (priceGbp === null || venue.retired || !isPublicRankablePub(venue)) return [];
    const { id, name, borough, lat, lng } = venue;
    return [{ distance: haversineKm([origin.lng, origin.lat], [lng, lat]), pub: { id, name, borough, lat, lng, priceGbp } }];
  }).sort((a, b) => a.distance - b.distance || a.pub.id.localeCompare(b.pub.id));
  return PINT_PRICE_CAPS_ASCENDING.filter(({ maxPrice }) => hasPintPriceCap(maxPrice)).map(({ maxPrice }) => ({
    maxPrice,
    pubs: priced.filter(({ pub }) => pub.priceGbp <= maxPrice).slice(0, PUBS_PER_BUDGET).map(({ pub }) => pub),
  }));
}
