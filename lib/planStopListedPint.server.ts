import "server-only";

import type { PlanState } from "@/lib/plan";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import { listedPintFromRow } from "@/lib/planVenueOptions";
import { lookupCanonicalVenue } from "@/lib/venueIndex";

/**
 * A member's read of a pint plan carries each stop's listed pint, so the made
 * plan, the guest view and the receipt price the stops the builder priced. A
 * plan in any other drink gets none. A failed lookup leaves the stop unpriced.
 */
export async function withListedStopPints(state: PlanState): Promise<PlanState> {
  if (state.context && !planUsesPintPrices(state.context)) return state;
  const stops = await Promise.all(state.stops.map(async (stop) => {
    try {
      const found = await lookupCanonicalVenue(stop.venueId);
      const listedPint = found.status === "found" ? listedPintFromRow(found.slimVenue as Record<string, unknown>) : undefined;
      return listedPint ? { ...stop, listedPint } : stop;
    } catch {
      return stop;
    }
  }));
  return { ...state, stops };
}
