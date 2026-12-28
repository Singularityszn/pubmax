import { trackEvent } from "@/lib/analytics";
import { isPlanStopCount } from "@/lib/planStopCount";

export type PlanCreationResponse = {
  created?: boolean;
  plan?: { plan?: { id?: unknown; inviteToken?: unknown }; stops?: unknown[]; inviteToken?: unknown };
  memberToken?: unknown;
  error?: unknown;
};

export function trackPlanCreation(created: unknown, stops: unknown) {
  if (created === true && Array.isArray(stops) && isPlanStopCount(stops.length)) {
    trackEvent("plan_created", { count: stops.length });
  }
}

type Stop = { venueId: string };

function pubCount(stops: readonly Stop[]) {
  return new Set(stops.map((stop) => stop.venueId).filter(Boolean)).size;
}

// Count the edit once, even if the visitor adds a whole group of pubs.
export function trackPlanStopAddition(before: readonly Stop[], after: readonly Stop[]) {
  if (pubCount(after) > pubCount(before)) trackEvent("stop_added", { surface: "plan" });
}
