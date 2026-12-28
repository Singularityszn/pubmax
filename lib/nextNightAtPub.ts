import type { Route } from "next";
import { DEFAULT_CITY_ID } from "@/lib/cities";
import { cityIdFromVenueId, isNationalBaseVenueId, venueCityPrefix } from "@/lib/cityVenueIds";
import { PLAN_MANUAL_ENTRY_HREF } from "@/lib/mapArrivalParams";
import { planPubReturnPath } from "@/lib/planAccountGate";

/** Start a new draft with only the public pub. No invitation details follow the guest. */
export function nextNightAtPubHref(venueId: string, name: string): Route | null {
  if (!name.trim() || !/^venue-[a-z0-9-]{1,120}$/.test(venueId) || isNationalBaseVenueId(venueId)) return null;
  const cityId = cityIdFromVenueId(venueId);
  if (!cityId && venueCityPrefix(venueId)) return null;
  return planPubReturnPath(`${PLAN_MANUAL_ENTRY_HREF}&via=repeat`, {
    acceptedVenueId: venueId, cityId: cityId ?? DEFAULT_CITY_ID,
  }) as Route;
}
