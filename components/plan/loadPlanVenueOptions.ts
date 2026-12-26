import type { CityId } from "@/lib/cities";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { planComposerVenueIndexPath } from "@/lib/planDestinationCity";
import { planVenueOptions } from "@/lib/planVenueOptions";
import { zonePintIndexFromSlimPayload } from "@/lib/zonePriceEstimate";

/** The editor refreshes the local list when the national stops change, never for a title or time edit. */
export function nationalStopKey(stops: readonly { venueId: string }[]) {
  return stops.map((stop) => stop.venueId).filter(isNationalBaseVenueId).join(",");
}

export async function loadPlanVenueOptions(cityId: CityId, nationalStops: string) {
  if (nationalStops) {
    const { nationalPlanVenues } = await import("./nationalPlanVenues");
    return { venues: await nationalPlanVenues(nationalStops.split(",")), zones: null };
  }
  const response = await fetch(planComposerVenueIndexPath(cityId));
  if (!response.ok) throw new Error("Could not read the city's pubs");
  const rows: unknown = await response.json();
  return { venues: planVenueOptions(rows), zones: zonePintIndexFromSlimPayload(rows, new Date().toISOString()) };
}
