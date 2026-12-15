import { isPlanActiveNow, type ActivePlanRef } from "@/lib/activePlan";
import { planScheduledEndMs } from "@/lib/inviteExpiry";
import { planHasRoute, type PlanState, type PlanStopDTO } from "@/lib/plan";
import { planBeaconLocation } from "@/lib/planBeacon";

function isStop(stop: PlanStopDTO): boolean {
  return Boolean(stop && Number.isInteger(stop.position) && stop.position >= 0
    && typeof stop.venueId === "string" && stop.venueId.trim()
    && typeof stop.venueName === "string" && stop.venueName.trim());
}

/** The stored cursor belongs to one member. Only a server arrival can locate the group. */
export function confirmedMeeting(ref: ActivePlanRef, response: unknown, now: number) {
  if (!ref.ownerId || !isPlanActiveNow(ref, now) || !response || typeof response !== "object") return null;
  if ("visibility" in response) return null;
  const state = response as PlanState;
  const { plan, stops, actions } = state;
  if (!plan || plan.id !== ref.id || typeof plan.startTime !== "string" || state.ending
    || !Array.isArray(stops) || !stops.every(isStop) || !planHasRoute(plan, stops.length)
    || new Set(stops.map((stop) => stop.position)).size !== stops.length
    || (actions != null && (!Array.isArray(actions) || actions.some((action) => !action)))) return null;
  const endsAt = planScheduledEndMs(plan.startTime);
  if (!endsAt || now >= endsAt || Date.parse(plan.startTime) !== Date.parse(ref.startTime)) return null;
  const pub = plan.status === "ready" ? stops.find((stop) => stop.position === 0)
    : plan.status === "active" ? planBeaconLocation(state, new Date(now)).current : null;
  if (!pub) return null;
  const { venueId, venueName, position } = pub;
  return { pub: { venueId, venueName, position }, endsAt, arrived: plan.status === "active" };
}
