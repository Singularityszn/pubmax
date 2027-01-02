// What a finished Plan can honestly say about its night. Pure.
// A check-in proves a stop. A listed price is what the plan picked, never what anyone paid.

import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { crewPresence } from "@/lib/crew";
import { formatDistance } from "@/lib/formatDistance";
import { haversineKm } from "@/lib/haversine";
import type { PlanCompletionDTO, PlanState } from "@/lib/plan";
import { planCurrency } from "@/lib/planRouteView";
import type { InviteStop } from "@/lib/planInviteDetails";
import { planDrinkName, planStopDrinkPence, savedPlanDrink } from "@/lib/planStopDrinkPrice";

type RecapNightStop = {
  venueId: string;
  venueName: string;
  position: number;
  /** Someone in the crew checked in here. */
  visited: boolean;
  imageUrl: string | null;
  /** The plan's drink at the pub's listed price, or null when no price is known. */
  pickPence: number | null;
};

export type RecapNight = {
  startTime: string;
  mates: { name: string; here: boolean }[];
  drink: string;
  stops: RecapNightStop[];
  /** A sum only when every visited stop has a price. */
  picksPence: number | null;
  /** "About 640 m". Null unless every visited stop has a known place. */
  distance: string | null;
};

/**
 * The pubs on the final route that somebody checked in to, by venue id.
 * A check-in names its pub, so it follows the pub when the route moves it. An
 * older check-in has only a position, which means a pub only on the route it was
 * made on. `completion.qualifyingArrival` proves nothing here: the store picks
 * it by position, so it can point at a pub that replaced the one people were in.
 */
export function visitedPubs(state: Pick<PlanState, "actions">, completion: Pick<PlanCompletionDTO, "routeRevision" | "routeSnapshot">): Set<string> {
  const visited = new Set<string>();
  for (const action of state.actions ?? []) {
    if (action.type !== "arrived") continue;
    const { venueId } = action;
    const sameRoute = (action.routeRevision ?? 1) === completion.routeRevision;
    const stop = completion.routeSnapshot.find((item) => venueId
      ? canonicalBundledVenueId(item.venueId) === canonicalBundledVenueId(venueId)
      : sameRoute && item.position === action.stopPosition);
    if (stop) visited.add(stop.venueId);
  }
  return visited;
}

export function recapNight(state: PlanState, completion: PlanCompletionDTO, venues: readonly InviteStop[], arrived: ReadonlySet<string>): RecapNight {
  const drink = savedPlanDrink(state);
  const visited = visitedPubs(state, completion);
  const known = new Map(venues.map((venue) => [venue.venueId, venue]));
  const stops = completion.routeSnapshot
    .slice()
    .sort((left, right) => left.position - right.position)
    .map((stop) => {
      const venue = known.get(stop.venueId);
      return {
        venueId: stop.venueId,
        venueName: stop.venueName,
        position: stop.position,
        visited: visited.has(stop.venueId),
        imageUrl: venue?.imageUrl ?? null,
        pickPence: planStopDrinkPence({ ...stop, listedPint: venue?.listedPint }, drink),
      };
    });
  const been = stops.filter((stop) => stop.visited);
  const places = been.map((stop) => known.get(stop.venueId)?.coordinates ?? null);
  let km = 0;
  for (let index = 1; index < places.length; index += 1) {
    const from = places[index - 1];
    const to = places[index];
    km = from && to ? km + haversineKm(from, to) : Number.NaN;
  }
  return {
    startTime: state.plan.startTime,
    mates: state.crew
      .map((mate) => ({ name: mate.name.trim(), here: arrived.has(mate.id) || crewPresence(mate.status).arrived }))
      .filter((mate) => mate.name),
    drink: planDrinkName(drink),
    stops,
    picksPence: been.length > 0 && planCurrency(been) && been.every((stop) => stop.pickPence !== null)
      ? been.reduce((sum, stop) => sum + (stop.pickPence ?? 0), 0)
      : null,
    distance: km > 0
      ? formatDistance(km * 1000, {
          roundToMetres: 10,
          metres: (value) => `About ${value} m`,
          kilometres: (value) => `About ${value.toFixed(1)} km`,
        })
      : null,
  };
}
