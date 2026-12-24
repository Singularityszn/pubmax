import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { haversineKm } from "@/lib/haversine";
import type { PlanState, PlanStopDTO } from "@/lib/plan";
import type { PlanPintPriceFields } from "@/lib/planPintPrice";
import type { SelectedDrinkPriceEvidence } from "@/lib/planSelectedDrinkPriceEvidence";
import { isPlanTerminal } from "@/lib/planTerminal";
import { legMinutes } from "@/lib/routeLegs";
import type { SlidingDoorsPoints } from "@/lib/slidingDoors";
import { pubClosureLabel } from "@/lib/verifiedClosedPubs";

/** Every offer costs one pub read for its place on the map. */
const MAX_OFFERS = 6;

export type StopOffer = PlanPintPriceFields & {
  venueId: string;
  venueName: string;
  selectedDrinkPriceEvidence?: SelectedDrinkPriceEvidence;
};

export type StopChangeTarget = {
  stop: PlanStopDTO;
  index: number;
  /** The pub the group walks from, and the one after. Null at either end. */
  from: { stop: PlanStopDTO; index: number } | null;
  to: { stop: PlanStopDTO; index: number } | null;
};

function ordered(plan: PlanState): PlanStopDTO[] {
  return [...plan.stops].sort((a, b) => a.position - b.position);
}

/**
 * The stop the host may change: the one they are heading to, or the first
 * after it that the server still lets anyone change. Checked in and skipped
 * stops are history, and a kept first pub never moves.
 */
export function stopChangeTarget(plan: PlanState, cursor: number): StopChangeTarget | null {
  // The planner searches a night area, so a plan without one has nothing to offer.
  if (isPlanTerminal(plan.plan.status) || plan.ending || !plan.context?.nightArea) return null;
  const stops = ordered(plan);
  const positions = (type: "arrived" | "skipped") => (plan.actions ?? [])
    .flatMap((action) => action.type === type && action.stopPosition !== null ? [action.stopPosition] : []);
  const arrived = positions("arrived");
  const skipped = positions("skipped").filter((position) => !arrived.includes(position));
  const passed = Math.max(-1, ...arrived, ...skipped);
  const index = stops.findIndex((stop, at) => at >= cursor && stop.position > passed
    && !(at === 0 && plan.plan.anchorVenueId));
  const stop = stops[index];
  if (!stop) return null;
  const at = (i: number) => stops[i] ? { stop: stops[i], index: i } : null;
  return {
    stop,
    index,
    from: at(stops.findLastIndex((before, i) => i < index && !skipped.includes(before.position))),
    to: at(index + 1),
  };
}

/** The pubs the planner found, without the ones on the route or known to have closed. */
export function stopOffers(
  plan: PlanState,
  target: StopChangeTarget,
  generated: readonly (StopOffer & { alternatives: readonly StopOffer[] })[],
): StopOffer[] {
  const seen = new Set(plan.stops.map((stop) => canonicalBundledVenueId(stop.venueId)));
  const own = generated[target.index];
  return [...(own ? [own] : []), ...generated].flatMap((row) => [row, ...row.alternatives]).filter((offer) => {
    const id = canonicalBundledVenueId(offer.venueId);
    if (seen.has(id) || pubClosureLabel(offer.venueId)) return false;
    seen.add(id);
    return true;
  }).slice(0, MAX_OFFERS);
}

/** Straight-line minutes through a pub at the target's place, or null when a pub has no known place. */
export function stopWalk(target: StopChangeTarget, venueId: string, points: SlidingDoorsPoints): { leg: number; total: number } | null {
  const here = points.get(venueId);
  const neighbours = [target.from, target.to].flatMap((side) => side ? [points.get(side.stop.venueId)] : []);
  if (!here || neighbours.length === 0) return null;
  let km = 0;
  let first: number | null = null;
  for (const point of neighbours) {
    if (!point) return null;
    const leg = haversineKm([...point], [...here]);
    first ??= legMinutes(leg);
    km += leg;
  }
  return first === null ? null : { leg: first, total: legMinutes(km) };
}

export function nearestFirst(offers: readonly StopOffer[], target: StopChangeTarget, points: SlidingDoorsPoints): StopOffer[] {
  const minutes = (offer: StopOffer) => stopWalk(target, offer.venueId, points)?.total ?? Infinity;
  return [...offers].sort((a, b) => minutes(a) < minutes(b) ? -1 : minutes(a) > minutes(b) ? 1 : 0);
}

/** A cheap pint does not earn a long detour in the middle of a walk. */
const MAX_DETOUR_MINUTES = 10;

export function isShortDetour(offer: StopOffer, target: StopChangeTarget, points: SlidingDoorsPoints): boolean {
  const now = stopWalk(target, target.stop.venueId, points);
  const then = stopWalk(target, offer.venueId, points);
  return Boolean(now && then && then.total - now.total <= MAX_DETOUR_MINUTES);
}

export function stopsWithOffer(plan: PlanState, target: StopChangeTarget, offer: StopOffer): PlanStopDTO[] {
  return ordered(plan).map((stop, position) => position !== target.index ? { ...stop, position } : {
    venueId: offer.venueId,
    venueName: offer.venueName,
    position,
    ...(offer.selectedDrinkPriceEvidence ? { selectedDrinkPriceEvidence: offer.selectedDrinkPriceEvidence } : {}),
  });
}

export function holdsOffer(plan: PlanState, index: number, offer: StopOffer): boolean {
  const stop = ordered(plan)[index];
  return Boolean(stop) && canonicalBundledVenueId(stop!.venueId) === canonicalBundledVenueId(offer.venueId);
}

export type StopChangeState =
  | { phase: "idle" }
  | { phase: "asking"; requestId: number }
  | { phase: "refused"; message: string }
  | { phase: "offered"; offers: readonly StopOffer[]; points: SlidingDoorsPoints; index: number; error: string | null }
  | { phase: "saving"; requestId: number; offers: readonly StopOffer[]; points: SlidingDoorsPoints; index: number };

export type StopChangeEvent =
  | { type: "ask"; requestId: number }
  | { type: "answered"; requestId: number; offers: readonly StopOffer[]; points: SlidingDoorsPoints }
  | { type: "refused"; requestId: number; message: string }
  | { type: "another" }
  | { type: "confirm"; requestId: number }
  /** A null message ends the change. Any other keeps the offer to try again. */
  | { type: "save_ended"; requestId: number; message: string | null }
  | { type: "keep" };

export function transitionStopChange(state: StopChangeState, event: StopChangeEvent): StopChangeState {
  switch (event.type) {
    case "ask":
      return state.phase === "idle" || state.phase === "refused" ? { phase: "asking", requestId: event.requestId } : state;
    case "answered":
      return state.phase === "asking" && state.requestId === event.requestId && event.offers.length > 0
        ? { phase: "offered", offers: event.offers, points: event.points, index: 0, error: null } : state;
    case "refused":
      return state.phase === "asking" && state.requestId === event.requestId ? { phase: "refused", message: event.message } : state;
    case "another":
      return state.phase === "offered" && state.offers.length > 1
        ? { ...state, index: (state.index + 1) % state.offers.length, error: null } : state;
    case "confirm":
      return state.phase === "offered"
        ? { phase: "saving", requestId: event.requestId, offers: state.offers, points: state.points, index: state.index } : state;
    case "save_ended":
      if (state.phase !== "saving" || state.requestId !== event.requestId) return state;
      return event.message === null ? { phase: "idle" }
        : { phase: "offered", offers: state.offers, points: state.points, index: state.index, error: event.message };
    case "keep":
      return state.phase === "idle" || state.phase === "saving" ? state : { phase: "idle" };
    default: {
      const unreachable: never = event;
      return unreachable;
    }
  }
}
