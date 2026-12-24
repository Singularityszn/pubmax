// What a finished Plan can honestly say about its night. Pure.
// A check-in proves a stop. A listed price is what the plan picked, never what anyone paid.

import { crewPresence } from "@/lib/crew";
import { formatDistance } from "@/lib/formatDistance";
import { haversineKm } from "@/lib/haversine";
import type { PlanCompletionDTO, PlanState } from "@/lib/plan";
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

function visitedPositions(state: PlanState, completion: PlanCompletionDTO): Set<number> {
  const visited = new Set<number>();
  if (completion.qualifyingArrival) visited.add(completion.qualifyingArrival.stopPosition);
  for (const action of state.actions ?? []) {
    if (action.type !== "arrived" || action.stopPosition === null) continue;
    const stop = completion.routeSnapshot.find((item) => item.position === action.stopPosition);
    // The route can change during a night, so a check-in counts only for the pub it was made at.
    const samePub = action.venueId
      ? action.venueId === stop?.venueId
      : (action.routeRevision ?? 1) === completion.routeRevision;
    if (stop && samePub) visited.add(stop.position);
  }
  return visited;
}

export function recapNight(state: PlanState, completion: PlanCompletionDTO, venues: readonly InviteStop[]): RecapNight {
  const drink = savedPlanDrink(state);
  const visited = visitedPositions(state, completion);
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
        visited: visited.has(stop.position),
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
      .map((mate) => ({ name: mate.name.trim(), here: crewPresence(mate.status).arrived }))
      .filter((mate) => mate.name),
    drink: planDrinkName(drink),
    stops,
    picksPence: been.length > 0 && been.every((stop) => stop.pickPence !== null)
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
