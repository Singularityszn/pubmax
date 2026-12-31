import { areaClaimedByViewport, rememberedAreaNamesView } from "@/lib/areaButton";
import { enabledCityContainingPoint, getCity, pointInCityBounds, type CityId } from "@/lib/cities";
import { haversineKm } from "@/lib/haversine";
import { AREA_VIEW_KM, localPlaceName, type PlaceNameRow } from "@/lib/localPlaceName";
import { WHOLE_MAP_NAME } from "@/lib/mapDisplayName";
import { boundsAreUsable, viewReachKm } from "@/lib/mapViewReach";
import { getNightAreasForCity } from "@/lib/nightAreas";
import type { MapBounds } from "@/lib/slimShards";

/** Past this, a view shows far more than the city in the middle of it. */
const CITY_VIEW_KM = 100;
/**
 * Our city boxes are square and hold other towns, such as Watford and Salford.
 * Within this distance of its centre a point is the city itself. 15 km is the
 * widest circle that stays inside Greater London.
 */
const cityCoreKm = (id: CityId) => id === "london" ? 15 : 1.5;

/**
 * What the settled view is called: the link's own place, the area, the town,
 * or the whole map. `rows` are the names around the centre, null while unread,
 * and `waiting` says the answer needs them.
 */
export function mapPlaceNameFor({ cityId, center, bounds, arrival, rows }: {
  cityId: CityId;
  center: [number, number];
  bounds: MapBounds;
  arrival: { name: string; lat: number; lng: number } | null;
  rows: readonly PlaceNameRow[] | null;
}): { name: string; waiting: boolean } {
  const settled = (name: string) => ({ name, waiting: false });
  if (!boundsAreUsable(bounds)) return settled(arrival?.name ?? getCity(cityId).displayName);
  if (arrival && rememberedAreaNamesView({ kind: "area", center: [arrival.lng, arrival.lat] }, bounds, center)) {
    return settled(arrival.name);
  }
  const reach = viewReachKm(center, bounds);
  if (reach > CITY_VIEW_KM) return settled(WHOLE_MAP_NAME);
  const [lng, lat] = center;
  const own = getCity(cityId);
  const city = pointInCityBounds(lat, lng, own) ? own : enabledCityContainingPoint(lat, lng);
  if (city) {
    const claimed = areaClaimedByViewport(city.id, center, bounds);
    if (claimed) return settled(claimed.name);
    // The view a city's own map opens on is the city, whichever suburb is in the middle.
    if (reach > AREA_VIEW_KM && rememberedAreaNamesView({ kind: "area", center: city.mapView.center }, bounds, center)) {
      return settled(city.displayName);
    }
  }
  const fallback = city && haversineKm(center, city.mapView.center) <= cityCoreKm(city.id)
    ? city.displayName : WHOLE_MAP_NAME;
  if (!rows) return { name: fallback, waiting: true };
  // Our own areas already answered here: a view across two of them is neither.
  const overOwnArea = city !== null && getNightAreasForCity(city.id)
    .some((area) => haversineKm(center, [area.centre.lng, area.centre.lat]) <= area.radiusKm);
  return settled(localPlaceName(rows, center, reach, { areas: !overOwnArea }) ?? fallback);
}

/**
 * The name on the place button. A chosen area keeps its own name while the view
 * is over it. "Near me" is a choice of the reader's own place, so the place names it.
 */
export function mapChipLabelFor({ chosen, chosenInView, cityId, center, placeName }: {
  chosen: { cityId: CityId; label: string; kind: string } | null;
  chosenInView: boolean;
  cityId: CityId;
  center: [number, number];
  placeName: string;
}): string {
  if (!chosen || !chosenInView || chosen.cityId !== cityId) return placeName;
  if (chosen.kind === "near-me") return placeName === WHOLE_MAP_NAME ? chosen.label : placeName;
  if (chosen.kind === "city" && !pointInCityBounds(center[1], center[0], getCity(cityId))) return placeName;
  return chosen.label;
}
