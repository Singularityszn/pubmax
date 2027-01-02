import { formatMoneyPence } from "@/lib/formatGbp";
import { planCurrency } from "@/lib/planRouteView";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import { PLAN_STOP_MAX, type PlanState } from "@/lib/plan";
import { planAlcoholOptionalInviteLine } from "@/lib/planAlcoholOptional";
import { planCommunityCategory } from "@/lib/planDrinkServing";
import { cleanSelectedDrinkPriceEvidence, selectedDrinkPriceDescription } from "@/lib/planSelectedDrinkPriceEvidence";
import { savedPlanDrink, type PlanStopListedPint } from "@/lib/planStopDrinkPrice";
import { isPlanTerminal } from "@/lib/planTerminal";
import { eventTimings } from "@/lib/planEventSchedule";
import { isNightOver, planMeetingStop, planStopsAhead } from "@/lib/planStopsAhead";

export type InviteStop = {
  venueId: string;
  venueName: string;
  position: number;
  listedPint: Pick<PlanStopListedPint, "pence" | "observedAt"> | null;
  coordinates: [number, number] | null;
  address: string | null;
  imageUrl?: string | null;
};

/** Keep past stops in both the route count and the bill. Omit closures ahead. */
export function inviteRouteStops(state: PlanState, stops: readonly InviteStop[]) {
  return planStopsAhead(state, stops).filter((stop) => !stop.closure);
}

/** One pint at every stop on the route, or null when any price is missing. */
function inviteCost(state: PlanState, stops: readonly InviteStop[]) {
  if (!planUsesPintPrices(savedPlanDrink(state)) || !stops.length) return null;
  const priced = inviteRouteStops(state, stops);
  const currency = planCurrency(priced);
  if (!priced.length || !currency) return null;
  let pence = 0;
  for (const stop of priced) {
    if (!stop.listedPint) return null;
    pence += stop.listedPint.pence;
  }
  return { pence, currency };
}

export function inviteCostPerHead(state: PlanState, stops: readonly InviteStop[]): string | null {
  const cost = inviteCost(state, stops);
  return cost === null ? null : `${formatMoneyPence(cost.pence, cost.currency)} a head`;
}

// Only the public card crosses the server boundary. Keep crew, member credentials and private actions out.
export function inviteDetails(state: PlanState, venues: readonly InviteStop[], source: "initial" | "saved" = "saved") {
  const { id, title, startTime, note, anchorVenueId, status } = state.plan;
  const drink = savedPlanDrink(state);
  const usesPints = planUsesPintPrices(drink);
  const reportCategory = planCommunityCategory(drink);
  const known = new Map(venues.map(stop => [stop.venueId, stop]));
  const stops = planStopsAhead(state, state.stops).slice(0, PLAN_STOP_MAX).map(stop => {
    const venue = known.get(stop.venueId);
    const { closure, shut } = stop;
    const report = cleanSelectedDrinkPriceEvidence(stop.selectedDrinkPriceEvidence);
    const pint = source === "initial" ? venue?.listedPint : stop.listedPint;
    return {
      venueId: stop.venueId, venueName: stop.venueName, position: stop.position, closure, shut,
      listedPint: usesPints && pint && !closure ? { pence: pint.pence, observedAt: pint.observedAt } : null,
      drinkReport: report && !closure && report.category === reportCategory ? selectedDrinkPriceDescription(report, stop.venueId) : null,
      coordinates: venue?.coordinates ?? null,
      address: venue?.address ?? null,
    };
  });
  const event = eventTimings(state, stops);
  return {
    id, title, startTime, note, anchorVenueId, stops,
    ...(event && { event }),
    meetingPosition: planMeetingStop(state, state.stops)?.position ?? null,
    drink,
    costPence: inviteCost(state, stops)?.pence ?? null,
    alcoholOptionalLine: planAlcoholOptionalInviteLine({ title, context: state.context }),
    over: isNightOver(state),
    canAddToCalendar: !isPlanTerminal(status) && Date.parse(startTime) > Date.now(),
  };
}
