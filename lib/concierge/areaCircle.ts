import type { CityId } from "@/lib/cities";
import type { ConciergeIntent, ConciergeVenue } from "@/lib/concierge/rank";
import { haversineKm } from "@/lib/haversine";
import { nightAreaForMapQuery, nightAreaOverBorough } from "@/lib/nightAreas";
import { palPlaceInQuery } from "@/lib/palPlaces";

type AreaCircle = { lat: number; lng: number; radiusKm: number; label: string; only: boolean };

/**
 * A named night area ("Soho") is a circle on the map, which finds the pubs the
 * borough label hides. Any other area word has no circle and keeps the text
 * rules in rankConciergeVenues. An alias ("Clapham Junction") resolves to its
 * canonical area, so distances are measured from, and labelled with, that
 * area's own name ("Clapham"), never the alias. `only` marks a name that means
 * the night area in place of its borough ("Camden"). Shared by the Ask tools
 * and the Pal eval's independent answer-key resolver, so the two cannot drift.
 */
export function areaCircleForAsk(
  cityId: CityId,
  area: string | undefined,
): AreaCircle | undefined {
  const nightArea = area ? nightAreaForMapQuery(cityId, area) : null;
  return nightArea
    ? { ...nightArea.centre, radiusKm: nightArea.radiusKm, label: nightArea.name, only: nightAreaOverBorough(cityId, area!) !== null }
    : undefined;
}

const PLACE_RADII_KM = [0.8, 1.5] as const;
const ENOUGH_PUBS = 10;

/**
 * Where a drafted crawl looks. A station or landmark that is no night area
 * ("Covent Garden") is its own small circle, widened only where pubs are few.
 */
export function crawlArea(
  cityId: CityId, intent: ConciergeIntent, query: string, venues: readonly ConciergeVenue[],
): { intent: ConciergeIntent; areaCircle: AreaCircle | undefined } {
  const place = cityId === "london" ? palPlaceInQuery(query) : null;
  const areaCircle = areaCircleForAsk(cityId, place?.name ?? intent.area);
  if (!place) return { intent, areaCircle };
  if (areaCircle) return { intent: { ...intent, area: place.name }, areaCircle };
  const within = (km: number) => venues.filter((venue) => haversineKm([place.lng, place.lat], [venue.lng, venue.lat]) <= km).length;
  const radiusKm = PLACE_RADII_KM.find((km) => within(km) >= ENOUGH_PUBS) ?? PLACE_RADII_KM[1];
  return { intent: { ...intent, area: place.name }, areaCircle: { lat: place.lat, lng: place.lng, radiusKm, label: place.name, only: true } };
}
