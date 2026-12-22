import { DEFAULT_CITY_ID, type CityId } from "@/lib/cities";
import { usesLondonPriceIndex } from "@/lib/cityVenueIds";
import { withLoggedPints } from "@/lib/loggedPints";
import { loadNearbyPricedVenues, loadSlimVenuesForCityResult, type SlimVenueLoadResult } from "@/lib/venuesSlim";

import { fetchLoggedPints } from "./fetchLoggedPints";

/** The city's pubs at the prices the map shows. When the logs cannot be read, the listed prices stay. */
export async function loadNearVenues(cityId: CityId | string | null | undefined): Promise<SlimVenueLoadResult> {
  const [listed, logged] = await Promise.all([loadSlimVenuesForCityResult(cityId), fetchLoggedPints()]);
  return { ...listed, rows: withLoggedPints(listed.rows, logged ?? []) };
}

/** The same prices for the Nearby list, whose London file holds only the pubs with a listed price. */
export async function loadNearbyVenues(cityId: CityId): Promise<SlimVenueLoadResult> {
  const [priced, answer] = await Promise.all([loadNearbyPricedVenues(cityId), fetchLoggedPints()]);
  const logged = answer ?? [];
  const missing = new Set(cityId === DEFAULT_CITY_ID ? logged.map(({ venueId }) => venueId).filter(usesLondonPriceIndex) : []);
  for (const venue of priced.rows) missing.delete(venue.id);
  const others = missing.size > 0 && priced.status === "ready"
    ? (await loadSlimVenuesForCityResult(cityId)).rows.filter((venue) => missing.has(venue.id)) : [];
  return { ...priced, rows: withLoggedPints([...priced.rows, ...others], logged) };
}
