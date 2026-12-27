import { fetchLoggedPints } from "@/components/nearme/fetchLoggedPints";
import type { CityId } from "@/lib/cities";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { isRecord } from "@/lib/isRecord";
import { withPlanPints } from "@/lib/loggedPints";
import { planComposerVenueIndexPath } from "@/lib/planDestinationCity";
import { planVenueOptions } from "@/lib/planVenueOptions";
import { discardBody } from "@/lib/responseBody";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import type { SlimVenue } from "@/lib/venuesSlim";
import { zonePintIndexFromSlimPayload } from "@/lib/zonePriceEstimate";

/** The editor refreshes the local list when the national stops change, never for a title or time edit. */
export function nationalStopKey(stops: readonly { venueId: string }[]) {
  return stops.map((stop) => stop.venueId).filter(isNationalBaseVenueId).join(",");
}

export async function loadPlanVenueOptions(cityId: CityId, nationalStops: string, hasCityStops: boolean, signal?: AbortSignal) {
  if (nationalStops) {
    const { nationalPlanVenues } = await import("./nationalPlanVenues");
    const [pubs, city] = await Promise.all([
      nationalPlanVenues(nationalStops.split(","), signal), hasCityStops ? cityVenueOptions(cityId, signal) : null,
    ]);
    return { venues: city ? [...pubs, ...city.venues] : pubs, zones: city?.zones ?? null };
  }
  return cityVenueOptions(cityId, signal);
}

async function cityVenueOptions(cityId: CityId, signal?: AbortSignal) {
  const path = planComposerVenueIndexPath(cityId);
  const [response, logged] = await Promise.all([signal ? fetch(path, { signal }) : fetch(path), fetchLoggedPints()]);
  if (!response.ok) {
    discardBody(response);
    throw new Error("Could not read the city's pubs");
  }
  const payload: unknown = await response.json();
  const rows = (rowsFromSlimPayload(payload) ?? []).filter((row): row is SlimVenue => isRecord(row));
  return {
    venues: planVenueOptions(withPlanPints(rows, logged ?? [])),
    zones: zonePintIndexFromSlimPayload(payload, new Date().toISOString()),
  };
}
