import type { PlanState } from "@/lib/plan";
import { isRecord } from "@/lib/isRecord";

export const MINUTES_AT_EACH_PUB = 25;

export type EventSchedule = {
  meet: number;
  start: number;
  finish: number | null;
  walk: number | null;
  venues: string[];
};

function instant(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 && value < 253402214400000;
}

// Only times, an estimated walk and the ordered venue IDs belong in the Plan.
// Never pass through listing URLs, calendar fields or attendees.
export function cleanEventSchedule(value: unknown): EventSchedule | undefined {
  if (!isRecord(value)) return;
  const { meet, start, finish, walk, venues } = value;
  if (!instant(meet) || !instant(start) || meet > start) return;
  if (finish !== null && (!instant(finish) || finish <= start)) return;
  if (walk !== null && (finish === null || typeof walk !== "number" || !Number.isSafeInteger(walk) || walk < 0 || walk > 60)) return;
  if (!Array.isArray(venues) || venues.length !== 1 + Number(meet < start) + Number(walk !== null)
    || !venues.every(id => typeof id === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(id))) return;
  return { meet, start, finish, walk, venues: [...venues] };
}

export function scheduleForStops(value: unknown, start: string, stops: readonly { venueId: string }[]) {
  const schedule = cleanEventSchedule(value);
  if (schedule && schedule.meet === Date.parse(start) && stops.length === schedule.venues.length
    && stops.every((stop, i) => stop.venueId === schedule.venues[i])) return schedule;
}

export function scheduleForEdit(event: unknown, start: string, stops: readonly { venueId: string }[]) {
  const saved = cleanEventSchedule(event);
  if (saved?.walk != null && stops.length === saved.venues.length - 1) {
    return scheduleForStops({ ...saved, venues: saved.venues.slice(0, -1), walk: null }, start, stops);
  }
  return scheduleForStops(saved, start, stops);
}

export function laterArrival(schedule: EventSchedule) {
  return schedule.finish !== null && schedule.walk !== null ? schedule.finish + schedule.walk * 60_000 : null;
}

export function lastStopFinish(schedule: EventSchedule) {
  const arrival = laterArrival(schedule);
  return arrival === null ? schedule.finish : arrival + MINUTES_AT_EACH_PUB * 60_000;
}

export function eventTimings({ context, plan }: Pick<PlanState, "context" | "plan">,
  stops: readonly { venueId: string; venueName: string; shut: string | null }[]) {
  const schedule = scheduleForStops(context?.eventSchedule, plan.startTime, stops);
  if (!schedule) return;
  const at = stops[schedule.meet === schedule.start ? 0 : 1]!;
  const last = stops[stops.length - 1]!;
  if (at.shut) return;
  const london = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", weekday: "short", day: "numeric",
    month: "short", hour: "2-digit", minute: "2-digit" });
  const arrival = laterArrival(schedule);
  const next = arrival !== null && !last.shut;
  const end = next ? lastStopFinish(schedule) : schedule.finish;
  const start = `${at.venueName} at ${london.format(schedule.start)}`;
  const finish = schedule.finish ? `Finish ${london.format(schedule.finish)}` : "Finish not listed";
  return {
    label: [start, finish, next ? `${last.venueName} about ${london.format(arrival)}` : null].filter(Boolean).join(" · "),
    duration: end === null ? null : Math.ceil((end - schedule.meet) / 60_000),
  };
}
