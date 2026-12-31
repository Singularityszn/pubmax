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

type StopAhead = {
  /** The label of a pub that has closed, while the stop still lies ahead. */
  closure: string | null;
  /** The same label wherever nobody may be sent: also a stop that the group skipped or passed. */
  shut: string | null;
};

/** A night is over when it was ended, or when its scheduled end has passed. */
function isNightOver({ plan, actions, ending }: PlanNight): boolean {
  if (isPlanTerminal(plan.status) || ending) return true;
  const end = planScheduledEndMs(plan.startTime);
  return end === null ? Boolean(actions?.some((action) => action.type === "arrived")) : end <= Date.now();
}

function positionsOf(night: PlanNight, ...types: PlanActionDTO["type"][]): number[] {
  return (night.actions ?? []).flatMap((action) =>
    types.includes(action.type) && action.stopPosition !== null ? [action.stopPosition] : []);
}

/** The first agreed stop past every arrival and skip. A closed stop needs a new decision. */
export function nextUnvisitedStop<Stop extends Pick<PlanStopDTO, "venueId" | "position">>(
  night: PlanNight,
  stops: readonly Stop[],
): Stop | null {
  if (night.plan.status !== "active" || night.ending) return null;
  const passed = Math.max(-1, ...positionsOf(night, "arrived", "skipped"));
  const next = [...stops].sort((a, b) => a.position - b.position).find(stop => stop.position > passed);
  return next && !pubClosureLabel(next.venueId) ? next : null;
}

/**
 * The stops in order. Stops up to the last arrival or skip are history and stay
 * as they were, which is also the part of the route that the server no longer
 * lets anyone change.
 */
export function planStopsAhead<Stop extends Pick<PlanStopDTO, "venueId" | "position">>(
  night: PlanNight,
  stops: readonly Stop[],
): (Stop & StopAhead)[] {
  const over = isNightOver(night);
  const arrived = positionsOf(night, "arrived");
  const passed = Math.max(-1, ...arrived, ...positionsOf(night, "skipped"));
  return [...stops].sort((a, b) => a.position - b.position).map((stop) => {
    const shut = over || arrived.includes(stop.position) ? null : pubClosureLabel(stop.venueId);
    return { ...stop, shut, closure: stop.position <= passed ? null : shut };
  });
}

/**
 * Where a guest is told to meet: the first stop. When the group skipped it and
 * it has closed, the next open stop that they did not skip. A first stop that
 * has closed and still lies ahead stays the answer, because only the host knows
 * where to meet instead. Read `shut` before you send anyone.
 */
export function planMeetingStop<Stop extends Pick<PlanStopDTO, "venueId" | "position">>(
  night: PlanNight,
  stops: readonly Stop[],
): (Stop & StopAhead) | null {
  const ahead = planStopsAhead(night, stops);
  const first = ahead[0] ?? null;
  if (!first?.shut || first.closure) return first;
  const skipped = positionsOf(night, "skipped");
  const open = ahead.filter((stop) => !stop.shut);
  return open.find((stop) => !skipped.includes(stop.position)) ?? open[0] ?? first;
}
