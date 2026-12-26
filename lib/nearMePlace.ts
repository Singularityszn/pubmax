import { enabledCityContainingPoint, type CityId } from "@/lib/cities";
import { inPubMapBounds } from "@/lib/pubMapBounds.mjs";

export const OUTSIDE_MAP_COPY = "This map covers the UK and Ireland. Choose a place to explore.";

/** Which map answers a reader who stands here: one of our cities, none yet, or outside the map. */
export type NearMePlace = CityId | "uncovered" | "outside-map";

export function nearMePlace({ lat, lng }: { lat: number; lng: number }): NearMePlace {
  return enabledCityContainingPoint(lat, lng)?.id ?? (inPubMapBounds(lat, lng) ? "uncovered" : "outside-map");
}
