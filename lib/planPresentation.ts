import type { PlanState, PlanStopDTO } from "@/lib/plan";
import { londonDayKey } from "@/lib/londonHour";

export function planNewYearHoursNote(startTime: string | null): string | null {
  const start = startTime ? Date.parse(startTime) : NaN;
  if (!Number.isFinite(start)) return null;
  const day = londonDayKey(start).slice(5);
  return day === "12-31" || day === "01-01" ? "Check each pub’s New Year hours." : null;
}

export function formatPlanStartLabel(startTime: string): string {
  const parsed = Date.parse(startTime);
  if (!Number.isFinite(parsed)) return "Time to be confirmed";
  const date = new Date(parsed);
  const day = date.toLocaleDateString("en-GB", {
    timeZone: "Europe/London",
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  const time = date.toLocaleTimeString("en-GB", {
    timeZone: "Europe/London",
    hour: "2-digit",
    minute: "2-digit",
  });
  return `${day}, ${time}`;
}

/**
 * "Saturday 2 January at 7:00 pm". Built from parts, because browsers and Node
 * disagree about the comma and the case of "pm", and this line is hydrated.
 */
export function planStartWords(startTime: string): { weekday: string; line: string } | null {
  const parsed = Date.parse(startTime);
  if (!Number.isFinite(parsed)) return null;
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London", weekday: "long", day: "numeric", month: "long",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).formatToParts(parsed);
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((entry) => entry.type === type)?.value ?? "";
  const hour = Number(part("hour"));
  const weekday = part("weekday");
  return {
    weekday,
    line: `${weekday} ${part("day")} ${part("month")} at ${hour % 12 || 12}:${part("minute")} ${hour < 12 ? "am" : "pm"}`,
  };
}

export type PlanPresentation = {
  memberId: string;
  canEdit: boolean;
  mysteryEnabled: boolean;
  routeRevision: number;
};

type PlanPresentationFailure = "invalid" | "forbidden" | "conflict" | "error";
export type PlanPresentationResult = ({ ok: true } & PlanPresentation) | { ok: false; error: PlanPresentationFailure };

export function isPlanPresentation(value: unknown): value is PlanPresentation {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return typeof row.memberId === "string" && row.memberId.length > 0
    && typeof row.canEdit === "boolean" && typeof row.mysteryEnabled === "boolean"
    && Number.isInteger(row.routeRevision) && Number(row.routeRevision) >= 1;
}

export function planRevealScope(planId: string, memberId: string, accountId: string, revision: number): string {
  return `pubmax:plan-reveals:v1:${encodeURIComponent(planId)}:${encodeURIComponent(memberId)}:${encodeURIComponent(accountId)}:${revision}`;
}


export function planNightRefreshKey(state: PlanState): string {
  return JSON.stringify([state.plan.routeRevision, state.actions?.at(-1)?.id, state.plan.status]);
}

/** New stamped arrivals keep their venue because every route write preserves the completed prefix. */
export function planVisitedActions(state: PlanState) {
  const revision = Number(state.plan.routeRevision ?? 1);
  return (state.actions ?? []).filter((action) => typeof action.routeRevision === "number" && Number.isInteger(action.routeRevision) && action.routeRevision >= 1 && action.routeRevision <= revision
    && (action.type === "arrived" || action.type === "skipped")
    && state.stops.some((stop) => stop.position === action.stopPosition && stop.venueId === action.venueId));
}

export function planVisitedRevealPositions(state: PlanState): number[] {
  return planVisitedActions(state).flatMap((action) => action.stopPosition === null ? [] : [action.stopPosition]);
}

/** Where the group goes next: the stop after the last check-in or skip. An earlier stop that nobody marked is behind them. Vibes, the Tonight card and Night mode all read this. */
export function planNextStop<Stop extends Pick<PlanStopDTO, "position">>(state: PlanState, orderedStops: readonly Stop[]): Stop | null {
  const visited = planVisitedRevealPositions(state);
  return orderedStops[orderedStops.findLastIndex((stop) => visited.includes(stop.position)) + 1] ?? null;
}
