import { normalizePlanStopCount, planStopCountPhrase } from "@/lib/planStopCount";
import type { GeneratedPlanAnchor } from "./PlanComposer";

export type PlanLockValidationInput = {
  title: string;
  creatorName: string;
  startTime: string;
  completeStopCount: number;
  visibleStopCount: number;
  groundingProof?: string | null;
  singleStopVenueId?: string | null;
  planAnchor?: GeneratedPlanAnchor | null;
};

export function isMatchingAnchorOnlyPlan(input: {
  groundingProof?: string | null;
  completeStopCount: number;
  singleStopVenueId?: string | null;
  planAnchor?: GeneratedPlanAnchor | null;
}): boolean {
  return Boolean(
    input.groundingProof
    && input.completeStopCount === 1
    && input.singleStopVenueId
    && input.planAnchor?.outcome === "anchor-only"
    && input.planAnchor.venueId === input.singleStopVenueId,
  );
}

export const PLAN_START_TIME_HINT = "Choose a start time in the future.";
export const PLAN_START_TIME_ERROR = "Choose a London start time in the future.";

/**
 * The line under "Lock it in" while the button cannot be used yet. The button
 * stays tappable (aria-disabled) so the tap itself explains and moves focus;
 * this line says the same thing before the tap. Null once nothing is missing,
 * and while a request is in flight the button's own label carries the state.
 */
export function planLockHint({
  validation,
  busy,
  distinctStops,
  stopCountError,
  routeStale,
  startTimeIsValid,
}: {
  validation: { message: string; focus: "name" | null } | null;
  busy: boolean;
  distinctStops: boolean;
  stopCountError: string | null;
  routeStale: boolean;
  startTimeIsValid: boolean;
}): string | null {
  if (busy) return null;
  if (routeStale) return "Refresh the route before you save.";
  if (validation) return validation.message;
  if (!distinctStops) return PLAN_DISTINCT_STOPS_ERROR;
  if (stopCountError) return stopCountError;
  if (!startTimeIsValid) return PLAN_START_TIME_HINT;
  return null;
}

export const PLAN_DISTINCT_STOPS_ERROR = "Choose a different pub for each stop.";

/** A generated plan locks only with the stop count it was generated for. */
export function planStopCountLockError(
  requiredStopCount: unknown,
  completeStopCount: number,
): string | null {
  if (completeStopCount === normalizePlanStopCount(requiredStopCount)) return null;
  return `This plan needs ${planStopCountPhrase(requiredStopCount)}.`;
}

export function planLockValidationError({
  title,
  creatorName,
  startTime,
  completeStopCount,
  visibleStopCount,
  groundingProof = null,
  singleStopVenueId = null,
  planAnchor = null,
}: PlanLockValidationInput): { message: string; focus: "name" | null } | null {
  if (!title.trim()) {
    return { message: "Name the plan.", focus: null };
  }
  if (completeStopCount !== visibleStopCount) {
    return { message: "Choose a pub for every stop.", focus: null };
  }
  const missingName = !creatorName.trim();
  const missingTime = !startTime;
  const missingStops = completeStopCount === 0;
  if (!missingName && !missingTime && !missingStops) {
    // The guard is about the ANCHOR-ONLY DRAFT, never about the count. One Stop
    // is an ordinary requested size now (lib/planStopCount.ts), so refusing
    // every proof-carrying one-Stop composer would refuse the meetup the
    // drinker deliberately asked for. What may not be locked is an anchor-only
    // draft standing over some pub other than the one it was minted for.
    const anchorOnlyDraft = Boolean(groundingProof) && planAnchor?.outcome === "anchor-only";
    if (
      anchorOnlyDraft
      && !isMatchingAnchorOnlyPlan({
        groundingProof,
        completeStopCount,
        singleStopVenueId,
        planAnchor,
      })
    ) {
      return {
        message: "Refresh the route before you save.",
        focus: null,
      };
    }
    return null;
  }
  if (missingName && !missingTime && !missingStops) {
    return { message: "Add your name.", focus: "name" };
  }
  return {
    message: "Add your name, a start time and a pub.",
    focus: missingName ? "name" : null,
  };
}
