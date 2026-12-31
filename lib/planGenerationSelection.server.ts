import "server-only";

import type { ConciergeVenue } from "@/lib/concierge/rank";
import type { NightSignalClaim } from "@/lib/nightSignalClaims";
import { canAffectRoute } from "@/lib/nightSignalClaims";
import { priceEvidenceUsableForCeiling, type PlanPriceEvidence } from "@/lib/planRouteEvidence";
import type { NightContext } from "@/lib/nightPlanning";
import { planUsesPintPrices, type PlanConstraintReport } from "@/lib/planGenerationDto";
import { PLAN_NEAR_STATION_METRES, planNearStationName } from "@/lib/planGenerationRanking";
import { formatGbp } from "@/lib/formatGbp";
import { planBudgetMissLine } from "@/lib/planBudgetCrawl";
import {
  PLAN_ACCESSIBILITY_NEEDS,
  type PlanAccessibilityNeed,
} from "@/lib/planIntake";
import type { ParsedPlanGenerationIntake } from "@/lib/planGenerationIntake";
import { DEFAULT_PLAN_STOP_COUNT, normalizePlanStopCount, PLAN_STOP_COUNTS } from "@/lib/planStopCount";
import {
  planAccessEvidenceForVenue,
  planOpeningSchedulesForVenues,
  planPriceEvidenceForVenues,
} from "@/lib/planRouteEvidence.server";
import {
  cheapestGroundedPlanRoute,
  selectAnchoredGroundedPlanRoute,
  selectGroundedPlanRoute,
  type AnchoredGroundedPlanRouteSelection,
  type GroundedPlanRouteCandidate,
  type GroundedPlanRouteConstraints,
  type GroundedPlanRouteSelection,
  type SelectedGroundedPlanStop,
} from "@/lib/planRouteOptimizer";
import { pubStreetWalkKm } from "@/lib/pubWalkPairs.server";

export type ScoredPlanCandidate = {
  venue: ConciergeVenue;
  pintPriceEvidence?: PlanPriceEvidence | null;
  score: number;
  signalClaims: NightSignalClaim[];
  /** The chain that runs the pub, when one is known (lib/planRouteOptimizer.ts `oneStopPerOperator`). */
  operator?: string | null;
};

export type PlanGenerationSelection<T extends ScoredPlanCandidate> =
  | { ok: true; legacy: true; chosen: T[] }
  | {
      ok: true;
      legacy: false;
      chosen: T[];
      selection: Extract<GroundedPlanRouteSelection<T>, { ok: true }>;
      accessibilityEnforced: boolean;
    }
  | {
      ok: false;
      selection: Extract<GroundedPlanRouteSelection<T>, { ok: false }>;
      /** The must-have words the reader set, named in the refusal. Never a transport word. */
      mustHaves: string[];
      /**
       * Under a per-person budget, the cheapest fully priced route the search
       * found under every other rule, so the refusal can name it and its total.
       * Null without a budget, or when no route is fully priced.
       */
      cheapestRoute: PlanCheapestRoute | null;
      shorterRoute: PlanCheapestRoute | null;
    };

/** The cheapest route a budget refusal names, as the wire carries it. */
export type PlanCheapestRoute = {
  totalPence: number;
  stops: { venueId: string; venueName: string; pricePence: number; observedAt: string | null }[];
};

export type AnchoredPlanGenerationSelection<T extends ScoredPlanCandidate> =
  | {
      ok: true;
      outcome: "route";
      chosen: T[];
      selection: Extract<AnchoredGroundedPlanRouteSelection<T>, { outcome: "route" }>;
      accessibilityEnforced: boolean;
    }
  | {
      ok: true;
      outcome: "anchor-only";
      anchor: SelectedGroundedPlanStop<T>;
      anchorValue: T;
      accessibilityEnforced: boolean;
    }
  | { ok: false; reason: "ANCHOR_MISSING" | "ANCHOR_INELIGIBLE"; message: string };

/** Join canonical price, access, and opening evidence onto scored candidates. */
async function groundedRouteCandidates<T extends ScoredPlanCandidate>(
  candidates: readonly T[],
  now: number,
  usesPintPrices: boolean,
): Promise<GroundedPlanRouteCandidate<T>[]> {
  const venues = candidates.map(({ venue }) => venue);
  const missing = usesPintPrices ? candidates.filter((entry) => !entry.pintPriceEvidence).map(({ venue }) => venue) : [];
  const [priceEvidence, openingSchedules] = await Promise.all([
    missing.length ? planPriceEvidenceForVenues(missing, now) : null,
    planOpeningSchedulesForVenues(venues),
  ]);
  return candidates.map((candidate) => ({
    value: candidate,
    venueId: candidate.venue.id,
    venueName: candidate.venue.name,
    score: candidate.score,
    lat: candidate.venue.lat,
    lng: candidate.venue.lng,
    price: (usesPintPrices ? candidate.pintPriceEvidence ?? priceEvidence?.get(candidate.venue.id) : null)
      ?? { pence: null, source: null, confidenceState: "unknown" as const },
    promoted: candidate.venue.promoted === true,
    avoidedByReviewedSignal: candidate.signalClaims.some((claim) =>
      canAffectRoute(claim) && claim.routeEffect === "avoid"),
    access: planAccessEvidenceForVenue(candidate.venue),
    openingSchedule: openingSchedules.get(candidate.venue.id) ?? null,
    operator: candidate.operator ?? null,
  }));
}

/**
 * The first `count` candidates in score order, taking one per known operator
 * before a second branch of any chain. The ungrounded path's version of the
 * optimizer's `oneStopPerOperator` rule.
 */
export function firstCandidatesPerOperator<T extends ScoredPlanCandidate>(
  candidates: readonly T[],
  count: number,
): T[] {
  const chosen: T[] = [];
  const repeats: T[] = [];
  const operators = new Set<string>();
  for (const candidate of candidates) {
    if (chosen.length === count) break;
    if (candidate.operator && operators.has(candidate.operator)) {
      repeats.push(candidate);
      continue;
    }
    if (candidate.operator) operators.add(candidate.operator);
    chosen.push(candidate);
  }
  if (chosen.length === count) return chosen;
  // Not enough distinct pubs: fill with the strongest repeats, in score order.
  const filled = new Set([...chosen, ...repeats.slice(0, count - chosen.length)]);
  return candidates.filter((candidate) => filled.has(candidate));
}

function requiredAccessibilityNeeds(
  context: NightContext,
  intake: ParsedPlanGenerationIntake | null,
): PlanAccessibilityNeed[] {
  if (!intake?.idea && intake && !intake.handoff.skipped.includes("accessibility")) {
    return [...intake.handoff.accessibilityNeeds];
  }
  const contextNeeds = new Set([...context.accessibility, ...(intake?.handoff.accessibilityNeeds ?? [])]);
  return PLAN_ACCESSIBILITY_NEEDS.flatMap(({ id }) => contextNeeds.has(id) ? [id] : []);
}

function groundedConstraints(
  context: NightContext,
  intake: ParsedPlanGenerationIntake | null,
  accessibilityNeeds: readonly PlanAccessibilityNeed[],
  now: number,
): GroundedPlanRouteConstraints {
  return {
    exactArea: intake?.exactNightArea ?? null,
    accessibilityNeeds,
    budgetLimitPence: context.budgetLimitPence,
    budgetTier: context.budget,
    selectedDrinkPrice: !planUsesPintPrices(context),
    groupSize: context.groupSize,
    stopCount: normalizePlanStopCount(context.stopCount),
    transportConstraints: context.transportConstraints,
    maxWalkMinutes: intake?.idea?.maxWalkMinutes,
    requiredVisits: intake?.idea?.requiredVisits,
    routeWindow: intake?.routeWindow ?? null,
    now,
    streetWalkKm: pubStreetWalkKm,
    // Asking for a Spoons crawl is asking for one chain; otherwise one branch each.
    oneStopPerOperator: !context.wetherspoonsPreferred,
  };
}

/**
 * A tube or station word is a soft preference (scored in
 * lib/planGenerationRanking.ts). The report says what we could check: the
 * bundled station table is central London only, so a stop with no listed
 * station near it is unchecked, not far.
 */
function withTubeReport(
  report: PlanConstraintReport,
  context: NightContext,
  stops: readonly { lat: number; lng: number }[],
): PlanConstraintReport {
  if (!context.transportConstraints.includes("tube")) return report;
  const allNear = stops.length > 0 && stops.every((stop) => planNearStationName(stop.lat, stop.lng) !== null);
  return {
    ...report,
    hardConstraints: [
      ...report.hardConstraints,
      allNear
        ? { code: "tube_stations", status: "satisfied", message: `Tube: every stop is within ${PLAN_NEAR_STATION_METRES} m of a station.` }
        : { code: "tube_stations", status: "flagged", message: "Tube: we could not check station distance for these stops." },
    ],
  };
}

/** The must-haves a refusal names, in the words the reader would recognise. */
function mustHaveWords(
  context: NightContext,
  intake: ParsedPlanGenerationIntake | null,
  accessibilityNeeds: readonly PlanAccessibilityNeed[],
): string[] {
  const stopCount = normalizePlanStopCount(context.stopCount);
  return [
    ...PLAN_ACCESSIBILITY_NEEDS.flatMap(({ id, label }) => accessibilityNeeds.includes(id) ? [label.toLowerCase()] : []),
    ...(context.budgetLimitPence !== null ? [`a ${formatGbp(context.budgetLimitPence / 100)} budget`] : []),
    ...(intake?.routeWindow ? ["the time you picked"] : []),
    ...(intake?.idea?.maxWalkMinutes !== undefined ? [`up to ${intake.idea.maxWalkMinutes} minutes of walking`] : []),
    ...(intake?.idea?.activityLabel ? [intake.idea.activityLabel] : []),
    ...(intake?.idea?.withFood ? ["a pub serving food"] : []),
    ...(intake?.exactNightArea ? ["the exact patch"] : []),
    ...(stopCount !== DEFAULT_PLAN_STOP_COUNT ? [`${stopCount} stops`] : []),
  ];
}

/** The refusal names the needs that could not be verified together. */
function planRouteRefusalMessage(stopCount: number, areaName: string, mustHaves: readonly string[]): string {
  if (mustHaves.length === 0) {
    return `We could not verify a ${stopCount}-stop route in ${areaName} with the information available. Browse pubs on the map or change your request.`;
  }
  const named = mustHaves.length > 1
    ? `${mustHaves.slice(0, -1).join(", ")} and ${mustHaves.at(-1)}`
    : mustHaves[0];
  return `We could not verify a ${stopCount}-stop route in ${areaName} that fits ${named} with the information we have. Browse pubs on the map or change your request.`;
}

/**
 * The one sentence a refused generation reads. Under a budget, a fully priced
 * route that meets every other rule and still costs more means the budget is
 * what refused it, so the sentence names that route and its total (the £20
 * crawl, lib/planBudgetCrawl.ts). Otherwise it names the unverified must-haves.
 */
export function planGenerationRefusalMessage(
  context: Pick<NightContext, "stopCount" | "budgetLimitPence">,
  areaName: string,
  mustHaves: readonly string[],
  cheapestRoute: PlanCheapestRoute | null,
  shorterRoute: PlanCheapestRoute | null = null,
): string {
  const stopCount = normalizePlanStopCount(context.stopCount);
  if (context.budgetLimitPence !== null && (shorterRoute || (cheapestRoute && cheapestRoute.totalPence > context.budgetLimitPence))) {
    const refusal = planBudgetMissLine({
      stopCount,
      areaName,
      limitPence: context.budgetLimitPence,
      cheapest: cheapestRoute?.stops ?? null,
    });
    if (!shorterRoute) return refusal;
    const names = shorterRoute.stops.map((stop) => stop.venueName).join(" and ");
    return `${refusal} Try ${shorterRoute.stops.length === 1 ? "one stop" : `${shorterRoute.stops.length} stops`} for ${formatGbp(shorterRoute.totalPence / 100)}: ${names}.`;
  }
  return planRouteRefusalMessage(stopCount, areaName, mustHaves);
}

/** The cheapest fully priced route under every rule but the budget, for the refusal. */
function cheapestRouteForRefusal<T>(
  grounded: readonly GroundedPlanRouteCandidate<T>[],
  constraints: GroundedPlanRouteConstraints,
): PlanCheapestRoute | null {
  const cheapest = cheapestGroundedPlanRoute(grounded, constraints);
  if (!cheapest) return null;
  return {
    totalPence: cheapest.totalPence,
    stops: cheapest.stops.map((stop) => ({
      venueId: stop.venueId,
      venueName: stop.venueName,
      pricePence: stop.price.pence!,
      observedAt: stop.price.source?.observedAt ?? null,
    })),
  };
}

/** Join canonical evidence and run the hard-constraint optimizer. */
export async function selectPlanGenerationCandidates<T extends ScoredPlanCandidate>(
  candidates: readonly T[],
  context: NightContext,
  intake: ParsedPlanGenerationIntake | null,
  now: number,
): Promise<PlanGenerationSelection<T>> {
  const accessibilityNeeds = requiredAccessibilityNeeds(context, intake);
  const hasContextHardConstraint = accessibilityNeeds.length > 0
    || context.budgetLimitPence !== null
    || normalizePlanStopCount(context.stopCount) !== DEFAULT_PLAN_STOP_COUNT;
  const legacy = (): PlanGenerationSelection<T> => {
    const count = normalizePlanStopCount(context.stopCount);
    const chosen = context.wetherspoonsPreferred
      ? candidates.slice(0, count)
      : firstCandidatesPerOperator(candidates, count);
    return { ok: true, legacy: true, chosen };
  };
  // A transport word alone still takes the grounded route, so its report can
  // say the walk was heard, but it never turns a route into a refusal.
  const transportOnly = !intake && !hasContextHardConstraint;
  if (transportOnly && context.transportConstraints.length === 0) return legacy();
  const grounded = await groundedRouteCandidates(candidates, now, planUsesPintPrices(context));
  const constraints = groundedConstraints(context, intake, accessibilityNeeds, now);
  const selection = selectGroundedPlanRoute(grounded, constraints);
  if (selection.ok) {
    return {
      ok: true,
      legacy: false,
      chosen: selection.stops.map((stop) => stop.value),
      selection: { ...selection, constraintReport: withTubeReport(selection.constraintReport, context, selection.stops) },
      accessibilityEnforced: accessibilityNeeds.length > 0,
    };
  }
  if (transportOnly) return legacy();
  let shorterRoute: PlanCheapestRoute | null = null;
  // A shorter fallback skips the idea's visit checks and can reduce a mystery to one pub.
  if (constraints.budgetLimitPence !== null && !intake?.idea) {
    // Even allowing duplicates and ignoring other constraints, these are
    // the cheapest possible pints. Only the route search can confirm a fit.
    const prices = grounded
      .filter(({ price }) => priceEvidenceUsableForCeiling(price))
      .map(({ price }) => price.pence!)
      .sort((a, b) => a - b);
    const requested = normalizePlanStopCount(context.stopCount);
    for (const count of [...PLAN_STOP_COUNTS].reverse()) {
      if (count >= requested || count > prices.length) continue;
      const minimum = prices.slice(0, count).reduce((sum, price) => sum + price, 0);
      if (minimum > constraints.budgetLimitPence) continue;
      const route = cheapestRouteForRefusal(grounded, { ...constraints, stopCount: count });
      if (route && route.totalPence <= constraints.budgetLimitPence) {
        shorterRoute = route;
        break;
      }
    }
  }
  return {
    ok: false,
    selection,
    mustHaves: mustHaveWords(context, intake, accessibilityNeeds),
    shorterRoute,
    cheapestRoute: cheapestRouteForRefusal(grounded, constraints),
  };
}

/**
 * Run the anchor-pinned optimizer. Unlike the unanchored path this always joins
 * canonical evidence (the accepted Venue is grounded even without full intake)
 * and returns an honest route or one-Stop anchor-only outcome.
 */
export async function selectAnchoredPlanGenerationCandidates<T extends ScoredPlanCandidate>(
  candidates: readonly T[],
  context: NightContext,
  intake: ParsedPlanGenerationIntake | null,
  now: number,
  anchorVenueId: string,
): Promise<AnchoredPlanGenerationSelection<T>> {
  const accessibilityNeeds = requiredAccessibilityNeeds(context, intake);
  const selection = selectAnchoredGroundedPlanRoute(
    await groundedRouteCandidates(candidates, now, planUsesPintPrices(context)),
    groundedConstraints(context, intake, accessibilityNeeds, now),
    anchorVenueId,
  );
  if (!selection.ok) {
    let message: string;
    if (selection.reason === "ANCHOR_MISSING") {
      message = "We could not build a route from that pub right now. Try a different pub.";
    } else {
      const budget = formatGbp(context.budgetLimitPence! / 100);
      switch (selection.failure.requirement) {
        case "safety": message = "That pub fails the safety check."; break;
        case "exclusions": message = "That pub is excluded from plan suggestions."; break;
        case "budgetCeiling": message = `That pub's price is above your ${budget} budget.`; break;
        case "budgetEvidence": message = `We can't confirm that pub's price within your ${budget} budget.`; break;
        case "accessibility": {
          const need = selection.failure.need;
          const label = PLAN_ACCESSIBILITY_NEEDS.find(({ id }) => id === need)!.label.toLowerCase();
          message = `We can't confirm ${label} at that pub for your plan.`;
          break;
        }
      }
      message += " Your draft is kept.";
    }
    return { ok: false, reason: selection.reason, message };
  }
  const accessibilityEnforced = accessibilityNeeds.length > 0;
  return selection.outcome === "anchor-only"
    ? {
        ok: true,
        outcome: "anchor-only",
        anchor: selection.anchor,
        anchorValue: selection.anchor.value,
        accessibilityEnforced,
      }
    : {
        ok: true,
        outcome: "route",
        chosen: selection.stops.map((stop) => stop.value),
        selection: { ...selection, constraintReport: withTubeReport(selection.constraintReport, context, selection.stops) },
        accessibilityEnforced,
      };
}
