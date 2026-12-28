import type { PlanState } from "@/lib/plan";

/** The live Plan must still be the private repeat this host is editing or sharing. */
export function matchesRepeat(
  state: PlanState,
  id: string,
  expected: { startTime: string; venueIds: string[] },
): boolean {
  const { plan, stops } = state;
  return plan?.id === id && (plan.status === "draft" || plan.status === "ready")
    && Date.parse(plan.startTime) > Date.now() && Date.parse(plan.startTime) === Date.parse(expected.startTime)
    && Array.isArray(stops) && stops.length === expected.venueIds.length
    && stops.every((stop, i) => stop?.venueId === expected.venueIds[i]);
}
