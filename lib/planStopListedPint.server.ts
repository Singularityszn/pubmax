import "server-only";

import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { withPlanPints } from "@/lib/loggedPints";
import { loggedPintsForVenues } from "@/lib/loggedPints.server";
import { readNationalPlanPubs } from "@/lib/nationalPlanPubs.server";
import { planBeerEvidence } from "@/lib/planBeer.server";
import { selectedPlanBeer, type PlanDrink } from "@/lib/planDrinkServing";
import type { PlanState } from "@/lib/plan";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import type { PlanStopListedPint } from "@/lib/planStopDrinkPrice";
import { listedPintFromRow } from "@/lib/planVenueOptions";
import { lookupCanonicalVenue } from "@/lib/venueIndex";
import type { SlimVenue } from "@/lib/venuesSlim";

/** A city pub at the pint the map prints. When the logs cannot be read, the listed pint stays. */
async function atShownPint(pub: SlimVenue): Promise<SlimVenue> {
  return withPlanPints([pub], await loggedPintsForVenues([pub]).catch(() => []))[0] ?? pub;
}

/** The pint the map prints for one stop's pub. A failed lookup leaves the stop unpriced. */
async function listedStopPint(venueId: string): Promise<PlanStopListedPint | undefined> {
  try {
    if (isNationalBaseVenueId(venueId)) {
      const { pubs } = await readNationalPlanPubs([venueId]);
      return pubs.get(venueId)?.listedPint;
    }
    const found = await lookupCanonicalVenue(venueId);
    return found.status === "found"
      ? listedPintFromRow(await atShownPint(found.slimVenue) as Record<string, unknown>) : undefined;
  } catch {
    return undefined;
  }
}

/** Read the selected beer once per route. A missing quote must stay missing. */
export function planPintReader(drink?: PlanDrink | null) {
  const beer = selectedPlanBeer(drink);
  if (!beer) return listedStopPint;
  const prices = planBeerEvidence(beer, "london").catch(() => null);
  return async (venueId: string): Promise<PlanStopListedPint | undefined> => {
    const quote = (await prices)?.get(venueId);
    if (quote?.pence && quote.source) {
      return {
        beerId: beer.id,
        pence: quote.pence,
        sourceLabel: quote.source.label,
        sourceUrl: quote.source.url,
        observedAt: quote.source.observedAt,
      };
    }
    return isNationalBaseVenueId(venueId) ? listedStopPint(venueId) : undefined;
  };
}

export async function withListedStopPints(state: PlanState): Promise<PlanState> {
  if (state.context && !planUsesPintPrices(state.context)) return state;
  const beer = selectedPlanBeer(state.context);
  if (beer) {
    const readPint = planPintReader(state.context);
    const stops = await Promise.all(state.stops.map(async (stop) => ({
      ...stop, listedPint: await readPint(stop.venueId),
    })));
    return { ...state, stops };
  }
  const { pubs } = await readNationalPlanPubs(state.stops.map((stop) => stop.venueId));
  const stops = await Promise.all(state.stops.map(async (stop) => {
    const listedPint = isNationalBaseVenueId(stop.venueId) ? pubs.get(stop.venueId)?.listedPint : await listedStopPint(stop.venueId);
    return listedPint ? { ...stop, listedPint } : stop;
  }));
  return { ...state, stops };
}
