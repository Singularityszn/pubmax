import "server-only";

import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { readNationalPlanPubs } from "@/lib/nationalPlanPubs.server";
import type { PlanState } from "@/lib/plan";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import type { PlanStopListedPint } from "@/lib/planStopDrinkPrice";
import { listedPintFromRow } from "@/lib/planVenueOptions";
import { lookupCanonicalVenue } from "@/lib/venueIndex";

/** The listed pint the map prints for one stop's pub. A failed lookup leaves the stop unpriced. */
export async function listedStopPint(venueId: string): Promise<PlanStopListedPint | undefined> {
  try {
    const found = await lookupCanonicalVenue(venueId);
    return found.status === "found" ? listedPintFromRow(found.slimVenue as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * A member's read of a pint plan carries each stop's listed pint, so the made
 * plan, the guest view and the receipt price the stops the builder priced. A
 * plan in any other drink gets none.
 */
export async function withListedStopPints(state: PlanState): Promise<PlanState> {
  if (state.context && !planUsesPintPrices(state.context)) return state;
  const { pubs } = await readNationalPlanPubs(state.stops.map((stop) => stop.venueId));
  const stops = await Promise.all(state.stops.map(async (stop) => {
    const listedPint = isNationalBaseVenueId(stop.venueId) ? pubs.get(stop.venueId)?.listedPint : await listedStopPint(stop.venueId);
    return listedPint ? { ...stop, listedPint } : stop;
  }));
  return { ...state, stops };
}
