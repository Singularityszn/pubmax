import { formatGbp } from "@/lib/formatGbp";
import { planUsesPintPrices } from "@/lib/planGenerationDto";
import { PLAN_STOP_MAX, type PlanState } from "@/lib/plan";
import { planAlcoholOptionalInviteLine } from "@/lib/planAlcoholOptional";
import { planCommunityCategory } from "@/lib/planDrinkServing";
import { cleanSelectedDrinkPriceEvidence, selectedDrinkPriceDescription } from "@/lib/planSelectedDrinkPriceEvidence";
import { savedPlanDrink, type PlanStopListedPint } from "@/lib/planStopDrinkPrice";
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
  if (!planUsesPintPrices(savedPlanDrink(state)) || !stops.length) return null;
  let pence = 0;
  for (const stop of stops) {
    if (!stop.listedPint) return null;
    pence += stop.listedPint.pence;
  }
  return `${formatGbp(pence / 100)} a head`;
}

// Only the public card crosses the server boundary. Keep crew, member credentials and private actions out.
export function inviteDetails(state: PlanState, venues: readonly InviteStop[], source: "initial" | "saved" = "saved") {
  const { id, title, startTime, note, anchorVenueId, status } = state.plan;
  const drink = savedPlanDrink(state);
  const usesPints = planUsesPintPrices(drink);
  const reportCategory = planCommunityCategory(drink);
  const known = new Map(venues.map(stop => [stop.venueId, stop]));
  const stops = [...state.stops].sort((a, b) => a.position - b.position).slice(0, PLAN_STOP_MAX).map(stop => {
    const venue = known.get(stop.venueId);
    const report = cleanSelectedDrinkPriceEvidence(stop.selectedDrinkPriceEvidence);
    const pint = source === "initial" ? venue?.listedPint : stop.listedPint;
    return {
      venueId: stop.venueId, venueName: stop.venueName, position: stop.position,
      listedPint: usesPints && pint ? { pence: pint.pence, observedAt: pint.observedAt } : null,
      drinkReport: report && report.category === reportCategory ? selectedDrinkPriceDescription(report) : null,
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
