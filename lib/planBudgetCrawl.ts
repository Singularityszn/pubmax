// THE £20 CRAWL (launch plan section 3): a crawl whose listed pints fit a total.
//
// There is ONE budget path and this module only feeds it. The generator already
// reads a per-person route budget out of the words ("£20.00 per person", and
// now "a £20 crawl", lib/planPriceLimits.ts), carries it as
// `budgetLimitPence`, and the optimizer (lib/planRouteOptimizer.ts) only
// builds a route whose listed, attributable, non-stale pints add up to it at
// one pint a stop. So the chip adds words, never a second field, and the
// ledger below only reads what the generator returned.
//
// THREE RULES.
// 1. ONE LISTED PRICE A STOP, PER PERSON. A restored price can lack serving
//    evidence, so only matching pint quotes support the one-pint basis.
//    Nothing here suggests a second round: a stop is a pub, not a pint count.
// 2. EVERY FIGURE CARRIES ITS RECORD. A ledger row keeps its own serving,
//    publisher and read day. An estimate or a stop with no price leaves the
//    total out.
// 3. A TOTAL THAT DOES NOT FIT SAYS SO. Over the budget is a sentence with the
//    figure, never a colour.
//
// Pure and browser-safe.

import { formatGbp } from "@/lib/formatGbp";
import { matchingPlanPintPriceEvidence, planStopListedPintFallback, type PlanPintPriceEvidence } from "@/lib/planPintPrice";
import { planPriceLimits } from "@/lib/planPriceLimits";
import type { PlanVenueOption } from "@/lib/planVenueOptions";

/** The chip's budget: £20 a person, for one pint at each stop. */
export const PLAN_BUDGET_CRAWL_PENCE = 2_000;

/** The chip's words. */
export const PLAN_BUDGET_CRAWL_LABEL = "£20 crawl";

/** What the chip says it does, under the chip. */
export const PLAN_BUDGET_CRAWL_NOTE = "Stops whose listed pints add up to £20 or less, one pint a stop.";

/**
 * The words the chip adds to an ask, or the ask itself when it already names a
 * route budget: a budget the reader typed is theirs, and it wins.
 */
export function planBudgetCrawlQuery(query: string): string {
  const trimmed = query.trim();
  if (!trimmed) return trimmed;
  if (planPriceLimits(trimmed).routeBudgetPence !== null) return trimmed;
  return `${trimmed.replace(/[.,;\s]+$/, "")}, a £${PLAN_BUDGET_CRAWL_PENCE / 100} crawl`;
}

/** One stop as the ledger reads it. */
export type PlanBudgetLedgerStop = {
  venueId: string;
  venueName: string;
  pricePence: number | null | undefined;
  priceKind?: "listed" | "estimated";
  pintPriceEvidence?: PlanPintPriceEvidence;
};

/** A stop as the composer holds it, before the ledger reads it. */
export type PlanBudgetLedgerSourceStop = {
  venueId: string;
  venueName: string;
  estimatedPintPricePence?: number | null;
  priceKind?: "listed" | "estimated";
  pintPriceEvidence?: PlanPintPriceEvidence;
  selectedDrinkPriceEvidence?: unknown;
};

/**
 * The stops the ledger counts. A stop that carries no figure borrows the
 * venue's one listed pint under the same rule the card's price stamp uses, so
 * a pub never reads priced on its card and unpriced in the total.
 */
export function planBudgetLedgerStops(
  stops: readonly PlanBudgetLedgerSourceStop[],
  venues: ReadonlyMap<string, PlanVenueOption>,
  zoneEstimateShown: (stop: PlanBudgetLedgerSourceStop) => boolean,
): PlanBudgetLedgerStop[] {
  return stops.map((stop) => {
    const listed = planStopListedPintFallback(stop, venues.get(stop.venueId), zoneEstimateShown(stop));
    return {
      venueId: stop.venueId,
      venueName: stop.venueName,
      pricePence: stop.estimatedPintPricePence ?? listed?.pence ?? null,
      priceKind: stop.priceKind ?? (listed ? "listed" : undefined),
      pintPriceEvidence: stop.pintPriceEvidence ?? listed ?? undefined,
    };
  });
}

type PlanBudgetLedgerRow = {
  position: number;
  venueName: string;
  /** "£4.80", or null when this stop has no listed figure. */
  price: string | null;
  pintPriceEvidence: PlanPintPriceEvidence | null;
  /** The running total after this stop, or null once a stop has no figure. */
  runningTotal: string | null;
};

export type PlanBudgetLedger = {
  rows: PlanBudgetLedgerRow[];
  limit: string;
  /** Sum of listed prices, or null when a stop has no listed price. */
  totalPence: number | null;
  /** True or false against the limit, null with no total. */
  fits: boolean | null;
  allPintServingsKnown: boolean;
  /** The one summary line under the rows. */
  summary: string;
};

function listedPence(stop: PlanBudgetLedgerStop): number | null {
  const pence = stop.pricePence;
  if (stop.priceKind === "estimated") return null;
  return typeof pence === "number" && Number.isSafeInteger(pence) && pence > 0 ? pence : null;
}

/** The running ledger for a route under a per-person budget. */
export function planBudgetLedger(
  stops: readonly PlanBudgetLedgerStop[],
  limitPence: number,
): PlanBudgetLedger {
  let running: number | null = 0;
  const rows = stops.map((stop, index): PlanBudgetLedgerRow => {
    const pence = listedPence(stop);
    running = running === null || pence === null ? null : running + pence;
    return {
      position: index + 1,
      venueName: stop.venueName,
      price: pence === null ? null : formatGbp(pence / 100),
      pintPriceEvidence: matchingPlanPintPriceEvidence(stop.venueId, pence, stop.priceKind, stop.pintPriceEvidence),
      runningTotal: running === null ? null : formatGbp(running / 100),
    };
  });
  const totalPence: number | null = running;
  const limit = formatGbp(limitPence / 100);
  const fits = totalPence === null ? null : totalPence <= limitPence;
  const allPintServingsKnown = rows.length > 0 && rows.every((row) => row.pintPriceEvidence?.serving === "pint");
  const basis = allPintServingsKnown ? "for one pint at each stop" : "in listed prices";
  const summary = totalPence === null
    ? `No total yet: a stop has no listed pint price, so we cannot say it fits ${limit}.`
    : `${formatGbp(totalPence / 100)} ${basis}, ${fits ? "inside" : "over"} your ${limit}.`;
  return { rows, limit, totalPence, fits, allPintServingsKnown, summary };
}

/** One stop of the cheapest route the generator could find, for a refusal. */
export type PlanBudgetMissStop = { venueName: string; pricePence: number };

/**
 * The refusal when no route fits the budget, naming the cheapest one the
 * generator could find and its total, so the reader can raise the budget or
 * change the area knowing what it would take.
 */
export function planBudgetMissLine(input: {
  stopCount: number;
  areaName: string;
  limitPence: number;
  cheapest: readonly PlanBudgetMissStop[] | null;
}): string {
  const limit = formatGbp(input.limitPence / 100);
  const head = `No ${input.stopCount}-stop route in ${input.areaName} fits ${limit} for one listed pint at each stop.`;
  if (!input.cheapest || input.cheapest.length === 0) {
    return `${head} We could not find a fully priced route to compare.`;
  }
  const total = input.cheapest.reduce((sum, stop) => sum + stop.pricePence, 0);
  const names = input.cheapest.map((stop) => stop.venueName);
  const named = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
  return `${head} The cheapest we found is ${formatGbp(total / 100)}: ${named}.`;
}
