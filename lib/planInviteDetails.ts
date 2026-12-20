import { formatGbp } from "@/lib/formatGbp";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import { PLAN_STOP_MAX, type PlanState } from "@/lib/plan";
import { planAlcoholOptionalInviteLine } from "@/lib/planAlcoholOptional";
import { planStopDrinkPence, savedPlanDrink, type PlanStopListedPint } from "@/lib/planStopDrinkPrice";
import { isPlanTerminal } from "@/lib/planTerminal";

export type InviteStop = {
  venueId: string;
  venueName: string;
  position: number;
  listedPint: Pick<PlanStopListedPint, "pence" | "observedAt"> | null;
  coordinates: [number, number] | null;
  address: string | null;
  imageUrl?: string | null;
};

export function inviteCostPerHead(state: PlanState, stops: readonly InviteStop[]): string | null {
  const drink = savedPlanDrink(state);
  const stateStops = new Map(state.stops.map((stop) => [stop.venueId, stop]));
  const prices = stops.map((stop) => planStopDrinkPence({
    listedPint: stop.listedPint,
    selectedDrinkPriceEvidence: stateStops.get(stop.venueId)?.selectedDrinkPriceEvidence,
  }, drink));
  return prices.length > 0 && prices.every((price) => price !== null)
    ? `${formatGbp(prices.reduce<number>((total, price) => total + (price ?? 0), 0) / 100)} a head`
    : null;
}

// Only the public card crosses the server boundary. Keep crew, member credentials and private actions out.
export function inviteDetails(state: PlanState, venues: readonly InviteStop[], source: "initial" | "saved" = "saved") {
  const { id, title, startTime, note, anchorVenueId, status } = state.plan;
  const drink = savedPlanDrink(state);
  const usesPints = planUsesPintPrices(drink);
  const known = new Map(venues.map(stop => [stop.venueId, stop]));
  const stops = [...state.stops].sort((a, b) => a.position - b.position).slice(0, PLAN_STOP_MAX).map(stop => {
    const venue = known.get(stop.venueId);
    const pint = source === "initial" ? venue?.listedPint : stop.listedPint;
    return {
      venueId: stop.venueId, venueName: stop.venueName, position: stop.position,
      listedPint: usesPints && pint ? { pence: pint.pence, observedAt: pint.observedAt } : null,
      coordinates: venue?.coordinates ?? null,
      address: venue?.address ?? null,
      imageUrl: venue?.imageUrl ?? null,
    };
  });
  return {
    id, title, startTime, note, anchorVenueId, stops,
    drink,
    costPerHead: inviteCostPerHead(state, stops),
    alcoholOptionalLine: planAlcoholOptionalInviteLine({ title, context: state.context }),
    canAddToCalendar: !isPlanTerminal(status) && Date.parse(startTime) > Date.now(),
  };
}
