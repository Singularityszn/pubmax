import type { DraftStop } from "@/components/plan/PlanComposer";
import type { StopZoneEstimate } from "@/components/plan/usePlanPriceAbsence";
import { currencyForVenueId, formatMoneyPence } from "@/lib/formatGbp";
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
  const currency = currencyForVenueId(stop.venueId);
  const drink = stop.selectedDrinkPriceEvidence;
  if (drink) return { text: formatMoneyPence(drink.pence, currency), bandClass: "", pence: drink.pence, pint: false };
  if (!allowPintPrices) return null;
  const pence = stop.estimatedPintPricePence;
  if (typeof pence !== "number" || pence <= 0) {
    if (estimate) return { ...estimate.stamp, pence: estimate.pence, pint: true };
    const listed = planStopListedPintFallback(stop, venue, false);
    return listed ? {
      text: formatMoneyPence(listed.pence, currency),
      bandClass: currency === "EUR" ? "" : priceBandClass(priceBand(listed.pence / 100, priceBandAreaForVenue(stop.venueId, venue))),
      pence: listed.pence,
      pint: true,
    } : null;
  }
  const evidence = matchingPlanPintPriceEvidence(stop.venueId, pence, stop.priceKind, stop.pintPriceEvidence);
  const pint = evidence?.serving === "pint";
  const band = pint && currency === "GBP" ? priceBand(pence / 100, priceBandAreaForVenue(stop.venueId, venue)) : null;
  const figure = formatMoneyPence(pence, currency);
  return { text: figure, bandClass: priceBandClass(band), pence, pint };
}
