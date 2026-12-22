import type { CityId } from "@/lib/cities";
import { loadSlimVenuesForCityResult, type SlimVenueLoadResult } from "@/lib/venuesSlim";

import { startNearPriceTrustRequest } from "./useNearPriceTrust";

/** The list does not wait longer than this for the logged prices. */
const LOGGED_PINTS_WAIT_MS = 3_000;

async function readLoggedPints() {
  const request = startNearPriceTrustRequest("/api/near-price-trust?logged=1");
  const timer = setTimeout(request.abort, LOGGED_PINTS_WAIT_MS);
  return request.promise.then(({ results }) => results, () => []).finally(() => clearTimeout(timer));
}

/**
 * The city's pubs at the prices the map shows: a pint that drinkers logged takes the place of the listed one.
 * When the logs cannot be read, the listed prices stay.
 */
export async function loadNearVenues(cityId: CityId | string | null | undefined): Promise<SlimVenueLoadResult> {
  const [listed, logged] = await Promise.all([loadSlimVenuesForCityResult(cityId), readLoggedPints()]);
  if (logged.length === 0) return listed;
  const byVenue = new Map(logged.map((pint) => [pint.venueId, pint]));
  return {
    ...listed,
    rows: listed.rows.map((venue) => {
      const pint = byVenue.get(venue.id);
      return pint ? {
        ...venue,
        cheapestPrice: pint.price,
        priceSource: pint.publisher ?? undefined,
        priceObservedAt: pint.observedAt ?? undefined,
        cheapestPint: undefined, measure: undefined, fairPint: undefined, bundlePint: undefined,
      } : venue;
    }),
  };
}
