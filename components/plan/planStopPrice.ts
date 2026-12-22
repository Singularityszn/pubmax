import type { DraftStop } from "@/components/plan/PlanComposer";
import type { StopZoneEstimate } from "@/components/plan/usePlanPriceAbsence";
import { formatPence } from "@/lib/formatGbp";
import { matchingPlanPintPriceEvidence, planStopListedPintFallback } from "@/lib/planPintPrice";
import type { PlanVenueOption } from "@/lib/planVenueOptions";
import { priceBand, priceBandAreaForVenue, priceBandClass } from "@/lib/priceBand";
import { pubClosureLabel } from "@/lib/verifiedClosedPubs";

type StopPrice = {
  text: string;
  bandClass: string;
  pence: number;
  pint: boolean;
};

export function draftStopClosure(stop: DraftStop): string | null {
  return stop.closure === undefined ? pubClosureLabel(stop.venueId) : stop.closure;
}

export function planStopPrice(
  stop: DraftStop,
  venue: PlanVenueOption | undefined,
  estimate: StopZoneEstimate,
  allowPintPrices: boolean,
): StopPrice | null {
  if (draftStopClosure(stop)) return null;
  const drink = stop.selectedDrinkPriceEvidence;
  if (drink) return { text: formatPence(drink.pence), bandClass: "", pence: drink.pence, pint: false };
  if (!allowPintPrices) return null;
  const pence = stop.estimatedPintPricePence;
  if (typeof pence !== "number" || pence <= 0) {
    if (estimate) return { ...estimate.stamp, pence: estimate.pence, pint: true };
    const listed = planStopListedPintFallback(stop, venue, false);
    return listed ? {
      text: formatPence(listed.pence),
      bandClass: priceBandClass(priceBand(listed.pence / 100, priceBandAreaForVenue(stop.venueId, venue))),
      pence: listed.pence,
      pint: true,
    } : null;
  }
  const evidence = matchingPlanPintPriceEvidence(stop.venueId, pence, stop.priceKind, stop.pintPriceEvidence);
  const pint = evidence?.serving === "pint";
  const band = pint ? priceBand(pence / 100, priceBandAreaForVenue(stop.venueId, venue)) : null;
  const figure = formatPence(pence);
  return { text: figure, bandClass: priceBandClass(band), pence, pint };
}
