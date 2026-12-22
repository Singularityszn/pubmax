import { enabledCityContainingPoint, type CityId } from "@/lib/cities";
import { inUkBounds } from "@/lib/ukPlaceSearch";

export const OUTSIDE_UK_COPY = "You are outside the UK. This map covers UK pubs only.";

/** Which map answers a reader who stands here: one of our cities, none yet, or no UK map at all. */
export type NearMePlace = CityId | "uncovered" | "outside-uk";

export function nearMePlace({ lat, lng }: { lat: number; lng: number }): NearMePlace {
  return enabledCityContainingPoint(lat, lng)?.id ?? (inUkBounds(lat, lng) ? "uncovered" : "outside-uk");
}
