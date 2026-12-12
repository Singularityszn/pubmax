import type { Route } from "next";

import { cityAwareMapPath } from "@/lib/cityMapHref";
import { DEFAULT_CITY_ID, type CityId } from "@/lib/cities";

export type DiscoveryIntent = "drinks" | "coffee" | "work-spots";
export type DiscoveryIntentSurface = "landing" | "explore-search";

const SHOREDITCH_PATCH = "shoreditch";

/** Build the existing route for each public search choice. */
export function discoveryIntentHref(
  intent: DiscoveryIntent,
  surface: DiscoveryIntentSurface,
  cityId: CityId | null = DEFAULT_CITY_ID,
): Route {
  if (intent === "drinks" && surface === "landing") return "#drink-finder";

  if (intent === "drinks") {
    return cityAwareMapPath(
      cityId ?? DEFAULT_CITY_ID,
      new URLSearchParams({ drink: "beer" }),
    );
  }

  if (intent === "coffee") {
    return cityAwareMapPath(
      "london",
      new URLSearchParams({
        drink: "coffee",
        drinkMax: "5.00",
        area: SHOREDITCH_PATCH,
      }),
    );
  }

  return `/near?${new URLSearchParams({ mode: "desk", patch: SHOREDITCH_PATCH })}` as Route;
}

/** Keep a London-only destination visible when a visitor starts outside London. */
export function discoveryIntentCoverageNote(
  cityId: CityId | null = null,
): string {
  return cityId === "london"
    ? "Coffee prices and Work spots start in Shoreditch, London."
    : "Coffee and Work spots are London only. Both choices open in Shoreditch.";
}
