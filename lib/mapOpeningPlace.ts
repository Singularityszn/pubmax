import { DEFAULT_CITY_ID, getCity, pointInCityBounds, type CityId } from "@/lib/cities";
import type { MapOpeningLocation } from "@/lib/mapOpeningLocation";
import { nearMePlace } from "@/lib/nearMePlace";

/** A wider position than this can name the wrong town. */
const TOWN_ACCURACY_M = 5_000;

/**
 * Where a map with no link opens for a reader whose place it already knows:
 * "here" on this map, on another city's map, or null for this map's own view.
 * Only the default map gives way. A city map, a saved city and a chosen place
 * are the reader's own words, so they win over the location. Another town also
 * needs a permission the browser called granted and a position that names one town.
 */
export function openingPlaceFor({ cityId, location, savedCity, placeChosen }: {
  cityId: CityId;
  location: MapOpeningLocation;
  savedCity: CityId | null;
  placeChosen: boolean;
}): "here" | CityId | null {
  if (pointInCityBounds(location.lat, location.lng, getCity(cityId))) return "here";
  if (cityId !== DEFAULT_CITY_ID || placeChosen) return null;
  if (!location.granted || !(location.accuracy !== undefined && location.accuracy <= TOWN_ACCURACY_M)) return null;
  const place = nearMePlace(location);
  if (place === "outside-map" || (savedCity && savedCity !== place)) return null;
  return place === "uncovered" ? "here" : place;
}
