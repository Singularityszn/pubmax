// Which stops of a plan still lie ahead, and which of those have closed. Every
// screen that names, counts or prices a plan's stops reads this, so a past
// night keeps its pubs and a coming night sends nobody to a closed one.

import type { PlanActionDTO, PlanDTO, PlanStopDTO } from "@/lib/plan";
import { planScheduledEndMs } from "@/lib/inviteExpiry";
import { isPlanTerminal } from "@/lib/planTerminal";
import { pubClosureLabel } from "@/lib/verifiedClosedPubs";

export type PlanNight = {
  plan: Pick<PlanDTO, "startTime" | "status">;
  actions?: readonly Pick<PlanActionDTO, "type" | "stopPosition">[] | null;
  ending?: unknown;
};

/** A night is over when it was ended, or when its scheduled end has passed. */
function isNightOver({ plan, actions, ending }: PlanNight): boolean {
  if (isPlanTerminal(plan.status) || ending) return true;
  const end = planScheduledEndMs(plan.startTime);
  return end === null ? Boolean(actions?.some((action) => action.type === "arrived")) : end <= Date.now();
}

/**
 * The stops in order. `closure` says that the pub has closed and the group has
 * not been there. Stops up to the last arrival or skip stay as they were, which
 * is also the part of the route that the server no longer lets anyone change.
 */
export function planStopsAhead<Stop extends Pick<PlanStopDTO, "venueId" | "position">>(
  night: PlanNight,
  stops: readonly Stop[],
): (Stop & { closure: string | null })[] {
  const over = isNightOver(night);
  const passed = Math.max(-1, ...(night.actions ?? []).flatMap((action) =>
    (action.type === "arrived" || action.type === "skipped") && action.stopPosition !== null ? [action.stopPosition] : []));
  return [...stops].sort((a, b) => a.position - b.position).map((stop) => ({
    ...stop,
    closure: over || stop.position <= passed ? null : pubClosureLabel(stop.venueId),
  }));
}
