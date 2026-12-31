import { MAX_PLAN_STOP_COUNT } from "@/lib/planStopCount";

export type EventStopBlock = "already-stop" | "full" | "unknown-venue" | null;

/** Why the What's on pub can't be added as a stop, or null when it can. */
export function eventStopBlock(venueId: string | undefined, stopIds: readonly string[]): EventStopBlock {
  if (!venueId) return "unknown-venue";
  if (stopIds.includes(venueId)) return "already-stop";
  return stopIds.length >= MAX_PLAN_STOP_COUNT ? "full" : null;
}
