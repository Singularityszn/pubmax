import { londonWallParts, londonWallTimeToUtcMs } from "@/lib/londonWallTime";
import { SERVICE_DAY_ROLLBACK_HOUR, type LastPintDecision } from "@/lib/tfl";

// TfL names a timetable "Daily" when it holds one day only: the day on which
// TfL built the answer. TfL's cache serves one answer for 24 hours, so a "Daily"
// timetable can be yesterday's, with yesterday's last train.

// TfL's own change of day is not published. An answer built from 05:00 is today's.
const DAILY_BUILT_FROM_HOUR = 5;

export type DailyTimetableDay = {
  /** The service day `now` is in, as YYYY-MM-DD. */
  key: string;
  builtFrom: number;
  builtBefore: number;
};

function serviceDate(now: Date) {
  const p = londonWallParts(now);
  const day = p.hour < SERVICE_DAY_ROLLBACK_HOUR ? p.day - 1 : p.day;
  return { year: p.year, month: p.month, day };
}

export function serviceDayEnd(now: Date): number {
  const { year, month, day } = serviceDate(now);
  return londonWallTimeToUtcMs(year, month, day + 1, SERVICE_DAY_ROLLBACK_HOUR);
}

function validTrainTime(value: unknown): boolean {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

/** A reply can spend the service boundary in transit or in a browser snapshot. */
export function currentTrainService(
  { generatedAt, decision, station }: {
    generatedAt?: string;
    decision?: LastPintDecision | null;
    station?: { name?: string } | null;
  },
  end: number,
): boolean {
  if (station && typeof station.name !== "string") return false;
  if (decision?.leaveByIso != null && !validTrainTime(decision.leaveByIso)) return false;
  const times = decision?.leaveBys;
  if (times !== undefined && (!Array.isArray(times) || !times.every((train) =>
    typeof train?.lineName === "string" && typeof train.clock === "string" &&
    validTrainTime(train.leaveByIso)
  ))) return false;
  if (typeof generatedAt !== "string" || Date.now() >= end) return false;
  const generated = new Date(generatedAt);
  return Number.isFinite(generated.getTime()) && serviceDayEnd(generated) === end;
}

/** The service day that `now` is in, and when TfL must have built a "Daily" timetable for it. */
export function dailyTimetableDay(now: Date): DailyTimetableDay {
  const { year, month, day } = serviceDate(now);
  return {
    key: new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10),
    builtFrom: londonWallTimeToUtcMs(year, month, day, DAILY_BUILT_FROM_HOUR),
    builtBefore: londonWallTimeToUtcMs(year, month, day + 1, 0),
  };
}

/** Whether an answer that TfL's cache has held for `ageSeconds` was built for that service day. Unknown age: no. */
export function dailyTimetableIsFor(day: DailyTimetableDay, ageSeconds: number | undefined, nowMs: number): boolean {
  if (ageSeconds === undefined) return false;
  const builtAt = nowMs - ageSeconds * 1_000;
  return builtAt >= day.builtFrom && builtAt < day.builtBefore;
}

/**
 * The service day's own address for a timetable read. TfL's cache has no copy
 * of it from the day before, so TfL builds the answer new. It costs a slow
 * read, so a caller asks here only after the shared address gave a "Daily"
 * timetable for another day. Before a "Daily" answer can be the service day's,
 * this is the shared address.
 */
export function dailyTimetablePath(path: string, day: DailyTimetableDay, nowMs: number): string {
  if (nowMs < day.builtFrom) return path;
  return `${path}${path.includes("?") ? "&" : "?"}day=${day.key}`;
}
