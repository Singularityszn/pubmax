import { clampStopIndex } from "@/lib/activePlan";
import { orderedStops, stopDisposition } from "@/lib/nightCrawl";
import type { PlanState } from "@/lib/plan";
import { planNextStop, planVisitedActions } from "@/lib/planPresentation";
import type { PlanMutationOutboxEntry } from "@/lib/planHeldCheckIns";
import { isPlanTerminal } from "@/lib/planTerminal";

/** A saved cursor is a pending tap on this device. Only a stamped arrival puts the group at a pub. */
export function nightProgress(plan: PlanState, localCursor = 0, pending = false) {
  const stops = orderedStops(plan.stops);
  const actions = planVisitedActions(plan);
  const next = planNextStop(plan, stops);
  const passed = (next ? stops.indexOf(next) : stops.length) - 1;
  const finishedRoute = passed >= 0 && !next;
  const lastArrival = stops.findLastIndex(stop => stopDisposition(actions, stop.position) === "arrived");
  const checkedIn = lastArrival >= 0 && (lastArrival === passed || finishedRoute);
  const meeting = (checkedIn ? stops[lastArrival] : next) ?? null;
  const cursor = clampStopIndex(passed < 0 || pending ? Math.max(passed + 1, localCursor) : passed + 1, stops.length);
  return { stops, actions, checkedIn, meeting, cursor, finishedRoute, next,
    /** The last pub somebody reached. The way home starts here. */
    reached: stops[lastArrival] ?? null,
    skippedAll: finishedRoute && lastArrival < 0,
  };
}

/** The plan as this person sees it: with the check-ins and skips this device still holds. */
export function withHeldActions(plan: PlanState, held: readonly PlanMutationOutboxEntry[]): PlanState {
  if (!held.length) return plan;
  return { ...plan, actions: [...plan.actions ?? [], ...held.map(row => ({
    id: row.id, type: row.body.type, stopPosition: row.body.stopPosition, ending: null,
    createdAt: new Date(row.createdAt).toISOString(), routeRevision: row.body.expectedRouteRevision, venueId: row.body.venueId,
  }))] };
}

/**
 * Keep the newer of two reads of one plan. A read can start before a check-in
 * and answer after it. Route changes raise the revision and check-ins only
 * append, so a read behind on either is the older one.
 */
export function newerPlan(held: PlanState | null, read: PlanState): PlanState {
  if (!held || held.plan.id !== read.plan.id) return read;
  if ((held.ending || isPlanTerminal(held.plan.status)) && !read.ending && !isPlanTerminal(read.plan.status)) return held;
  const revision = (plan: PlanState) => Number(plan.plan.routeRevision ?? 1);
  const behind = revision(read) < revision(held) || (read.actions?.length ?? 0) < (held.actions?.length ?? 0);
  return behind ? held : read;
}
