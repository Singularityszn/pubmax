import { unmatchedPlanServing, type PlanDrink } from "@/lib/planDrinkServing";
import { selectedDrinkPriceEvidenceForPrice } from "@/lib/planSelectedDrinkPriceEvidence";
import { byPriceThen, isPriceLedAsk } from "@/lib/planStopSwap";
type PlanConstraintDisclosure = {
  code:
    | "safety"
    | "exclusions"
    | "exact_area"
    | "accessibility"
    | "budget_ceiling"
    | "opening_hours"
    | "transport_feasibility"
    | "short_walks"
    | "tube_stations";
  status: "satisfied" | "flagged";
  message: string;
};

export type PlanConstraintReport = {
  version: 1;
  source: "plan-intake-v1";
  hardConstraints: PlanConstraintDisclosure[];
  softRelaxations: Array<{
    code: "group_fit_unverified" | "value_price_evidence_incomplete";
    message: string;
  }>;
};

export type PlanStopConstraintFlag = {
  code: "opening_hours_unconfirmed" | "recurring_hours_exception_warning";
  message: string;
};

export type GroundedRouteTimingSummary = {
  /** Absent reads as "straight-line", the basis every timing had before street walks. */
  walkingBasis?: PlanWalkingBasis;
  straightLineWalkingKm: number;
  walkingMinutes: number;
  transferUncertaintyMinutes: number;
  scheduledRouteMinutes: number;
};

type PlanGenerationDtoVenue = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  cheapestPrice: number | null;
};

type PlanGenerationDtoCandidate = {
  venue: PlanGenerationDtoVenue;
  selectedDrinkPrice?: MapLensPrice | null;
  pintPriceEvidence?: PlanPriceEvidence | null;
  distance: number;
  reasons: readonly string[];
  tonightEvents: readonly {
    title: string;
    observedAt: string;
    source: { label: string };
  }[];
  signalClaims: readonly {
    publisher: string;
    claim: string;
    observedAt: string;
  }[];
};

type PlanGenerationDtoGroundedStop = {
  value: PlanGenerationDtoCandidate;
  price: PlanPriceEvidence;
  access: PlanAccessEvidence;
  opening: OpeningAssessment;
  visitWindow: { startsAt: string; endsAt: string } | null;
  constraintFlags: readonly PlanStopConstraintFlag[];
};

type PlanGenerationDtoWalking = {
  legs: readonly { toIndex: number; source: string }[];
  walkingMinutesFromPrevious: readonly (number | null)[];
};

type PlanGenerationDtoWeather = {
  condition: string;
  source: { publisher: string };
} & ({ observedAt: string } | { fetchedAt: string });

export function planWeatherProvenance(weather: PlanGenerationDtoWeather) {
  return {
    kind: "night_signal" as const,
    label: `${weather.source.publisher}${"fetchedAt" in weather ? " forecast" : ""}: ${weather.condition}`,
    asOf: "fetchedAt" in weather ? weather.fetchedAt : weather.observedAt,
  };
}

function venueDistanceKm(left: PlanGenerationDtoVenue, right: PlanGenerationDtoVenue): number {
  return haversineKm([left.lng, left.lat], [right.lng, right.lat]);
}

/**
 * Pint evidence prices only a beer (or unspecified) night. An alcohol-free or
 * other selected-drink night never borrows it: a pint price is not the price of
 * what that crew will drink, so a stated per-person ceiling on such a night
 * fails closed (422, budgetEvidence) rather than passing on alcoholic prices.
 */
export function planUsesPintPrices(context: PlanDrink): boolean {
  return !context.zeroProof && !unmatchedPlanServing(context) && (!context.drinkCategory || context.drinkCategory === "beer");
}

function planAlternativeDto(
  origin: PlanGenerationDtoVenue,
  candidate: PlanGenerationDtoCandidate,
  grounded: PlanGenerationDtoGroundedStop | null,
  priceContext: PlanDrink,
) {
  const alternative = candidate.venue;
  const usesPintPrices = planUsesPintPrices(priceContext);
  return {
    venueId: alternative.id,
    venueName: alternative.name,
    distanceKm: Number(venueDistanceKm(origin, alternative).toFixed(2)),
    estimatedPintPricePence: !usesPintPrices ? null : candidate.pintPriceEvidence ? candidate.pintPriceEvidence.pence : grounded
      ? grounded.price.pence
      : alternative.cheapestPrice === null
        ? null
        : Math.round(alternative.cheapestPrice * 100),
    priceEvidence: usesPintPrices ? candidate.pintPriceEvidence ?? grounded?.price ?? null : null,
    ...(usesPintPrices && candidate.pintPriceEvidence ? { priceCategory: "beer", priceServing: "pint" } : {}),
    selectedDrinkPriceEvidence: selectedDrinkPriceEvidenceForPrice(candidate.selectedDrinkPrice, priceContext),
    accessEvidence: grounded?.access ?? null,
    constraintFlags: grounded?.constraintFlags ?? [],
    operationalEvidence: {
      openingAtVisit: grounded?.opening.state ?? null,
      openingSource: grounded?.opening.source ?? null,
      visitWindow: grounded?.visitWindow ?? null,
      transportBasis: grounded
        ? `direct-distance at ${WALK_KMH} km/h plus 5 minutes uncertainty per leg`
        : "compact-straight-line",
    },
    provenance: [{
      kind: "venue_dataset",
      label: `PUBMAXX venue record for ${alternative.name}`,
    }],
  };
}

/** Pure projection from selected candidates and evidence to public Stop DTOs. */
/** How the walk into a stop was measured: routed, along the streets, or the straight line. */
function stopTransportBasis(legSource: string | undefined, grounded: boolean): string {
  if (legSource === "ors") return ROUTED_WALK_TRANSPORT_BASIS;
  if (legSource === "street") return STREET_WALK_TRANSPORT_BASIS;
  return grounded
    ? `direct-distance at ${WALK_KMH} km/h plus 5 minutes uncertainty per leg`
    : "compact-straight-line";
}

export function buildPlanGenerationStops(params: {
  chosen: readonly PlanGenerationDtoCandidate[];
  candidates: readonly PlanGenerationDtoCandidate[];
  groundedStops: readonly PlanGenerationDtoGroundedStop[] | null;
  groundedAlternatives: readonly (readonly PlanGenerationDtoGroundedStop[])[] | null;
  walkingEstimate: PlanGenerationDtoWalking;
  area: { name: string; lastReviewedAt: string | null };
  planningWeather: PlanGenerationDtoWeather | null;
  priceContext: PlanDrink & Partial<Pick<NightContext, "budget" | "budgetLimitPence">>;
}) {
  const {
    chosen,
    candidates,
    groundedStops,
    groundedAlternatives,
    walkingEstimate,
    planningWeather,
    priceContext,
  } = params;
  const usesPintPrices = planUsesPintPrices(priceContext);
  const priceLed = isPriceLedAsk(priceContext);
  const chosenVenueIds = new Set(chosen.map(({ venue }) => venue.id));

  return chosen.map(({ venue, distance, reasons, tonightEvents, signalClaims, pintPriceEvidence }, index) => {
    const grounded = groundedStops?.[index] ?? null;
    const groundedAlternativeCandidates = groundedAlternatives?.[index] ?? null;
    const alternatives = groundedAlternativeCandidates
      ? groundedAlternativeCandidates.map((entry) =>
          planAlternativeDto(venue, entry.value, entry, priceContext))
      : candidates
          .filter(({ venue: alternative }) => !chosenVenueIds.has(alternative.id))
          .map((entry) => planAlternativeDto(venue, entry, null, priceContext));
    const byDistance = alternatives.sort((left, right) => left.distanceKm - right.distanceKm);
    const legSource = walkingEstimate.legs.find((leg) => leg.toIndex === index)?.source;

    return {
      venueId: venue.id,
      venueName: venue.name,
      position: index,
      walkingMinutesFromPrevious: walkingEstimate.walkingMinutesFromPrevious[index] ?? null,
      distanceKm: Number(distance.toFixed(2)),
      estimatedPintPricePence: !usesPintPrices ? null : pintPriceEvidence ? pintPriceEvidence.pence : grounded
        ? grounded.price.pence
        : venue.cheapestPrice === null ? null : Math.round(venue.cheapestPrice * 100),
      priceEvidence: usesPintPrices ? pintPriceEvidence ?? grounded?.price ?? null : null,
      ...(usesPintPrices && pintPriceEvidence ? { priceCategory: "beer", priceServing: "pint" } : {}),
      selectedDrinkPriceEvidence: selectedDrinkPriceEvidenceForPrice(chosen[index]?.selectedDrinkPrice, priceContext),
      accessEvidence: grounded?.access ?? null,
      evidence: reasons,
      constraintFlags: grounded?.constraintFlags ?? [],
      operationalEvidence: {
        openingAtVisit: grounded?.opening.state ?? null,
        openingSource: grounded?.opening.source ?? null,
        visitWindow: grounded?.visitWindow ?? null,
        transportBasis: stopTransportBasis(legSource, grounded !== null),
      },
      provenance: [
        { kind: "venue_dataset", label: `PUBMAXX venue record for ${venue.name}` },
        ...tonightEvents.map((event) => ({
          kind: "night_signal" as const,
          label: `${event.source.label}: ${event.title}`,
          asOf: event.observedAt,
        })),
        ...signalClaims.map((signal) => ({
          kind: "night_signal" as const,
          label: `${signal.publisher}: ${signal.claim}`,
          asOf: signal.observedAt,
        })),
        ...(grounded?.opening.source ? [{
          kind: "night_signal" as const,
          label: grounded.opening.source.label,
          asOf: grounded.opening.source.observedAt,
        }] : []),
        ...(planningWeather ? [planWeatherProvenance(planningWeather)] : []),
      ],
      reason: `${distance < 0.5 ? "Close to the heart of the area" : `${distance.toFixed(1)} km from the area centre`}${reasons.length ? `, ${reasons.slice(0, 2).join(", ")}` : ""}.`,
      // A cheap or budgeted ask is offered its cheapest pubs, so a swap can keep to the ask.
      alternatives: (priceLed ? byPriceThen(byDistance) : byDistance).slice(0, 2),
    };
  });
}

export function planBudgetSummary(
  context: NightContext,
  prices: readonly (number | null)[],
): PlanBudgetSummary {
  const usesPintPrices = planUsesPintPrices(context);
  const complete = usesPintPrices && prices.every((price): price is number => price !== null);
  const estimatedPerPersonPence = complete ? prices.reduce((total, price) => total + price, 0) : null;
  return {
    currency: "GBP",
    limitPence: context.budgetLimitPence,
    estimatedPerPersonPence,
    estimatedCrewPence: estimatedPerPersonPence === null
      ? null
      : estimatedPerPersonPence * Math.max(1, context.groupSize ?? 1),
    withinLimit: context.budgetLimitPence === null || estimatedPerPersonPence === null
      ? null
      : estimatedPerPersonPence <= context.budgetLimitPence,
    basis: usesPintPrices ? "one-recorded-pint-per-stop" : "selected-drink-price-unavailable",
  };
}

const TIMING_BASIS_COPY: Record<PlanWalkingBasis, string> = {
  street: "street walking estimate; add five minutes uncertainty per transfer",
  mixed: "street walking estimate where mapped, straight-line elsewhere; add five minutes uncertainty per transfer",
  "straight-line": "straight-line walking estimate; add five minutes uncertainty per transfer",
};

export function planRouteTimingDisclosure(grounded: GroundedRouteTimingSummary | null) {
  return grounded ? {
    walkingSpeedKmh: WALK_KMH,
    walkingMinutes: grounded.walkingMinutes,
    transferUncertaintyMinutes: grounded.transferUncertaintyMinutes,
    scheduledRouteMinutes: grounded.scheduledRouteMinutes,
    basis: TIMING_BASIS_COPY[grounded.walkingBasis ?? "straight-line"],
  } : null;
}
import { haversineKm } from "@/lib/haversine";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import type { NightContext } from "@/lib/nightPlanning";
import type { PlanBudgetSummary } from "@/lib/planIntelligence";
import type {
  OpeningAssessment,
  PlanAccessEvidence,
  PlanPriceEvidence,
} from "@/lib/planRouteEvidence";
import type { PlanWalkingBasis } from "@/lib/planRouteOptimizer";
import { ROUTED_WALK_TRANSPORT_BASIS, STREET_WALK_TRANSPORT_BASIS, WALK_KMH } from "@/lib/routeLegs";
