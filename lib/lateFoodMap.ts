import type { Route } from "next";
import { DEFAULT_CITY_ID } from "@/lib/cities";
import { cityAwareMapPath } from "@/lib/cityMapHref";
import { cityIdFromVenueId } from "@/lib/cityVenueIds";
import { MAP_EXPERIENCE_LENS_URL_PARAM } from "@/lib/mapExperienceLensParam";

/** Opens the map's food view around the selected pub. */
export function lateFoodNearMapUrl(venueId: string): Route {
  const params = new URLSearchParams();
  params.set("sel", venueId);
  params.set(MAP_EXPERIENCE_LENS_URL_PARAM, "food");
  const resolvedCity = cityIdFromVenueId(venueId) ?? DEFAULT_CITY_ID;
  return cityAwareMapPath(resolvedCity, params);
}
