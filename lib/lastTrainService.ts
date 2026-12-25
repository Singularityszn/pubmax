// When TfL's timetable cannot be believed. TfL keeps answering the normal
// weekday timetable while a line is shut and on public holidays, so a last train
// read from it alone can be a train that never runs. Pure: the caller passes the
// clock and the Line Status body.

import { isBankHoliday } from "@/lib/lastOrders";
import { londonWallParts, londonWallTimeToUtcMs } from "@/lib/londonWallTime";
import { SERVICE_DAY_ROLLBACK_HOUR } from "@/lib/tfl";

export type LastTrainLineStatus = {
  id?: string;
  name?: string;
  modeName?: string;
  lineStatuses?: {
    statusSeverity?: number;
    statusSeverityDescription?: string;
    reason?: string;
    validityPeriods?: { fromDate?: string; toDate?: string }[];
  }[];
};

const PLANNED_CLOSURE = 4;
// A closure in force at 23:00 takes the last train with it. One that ends in the
// afternoon does not, and TfL often ends a whole-day closure at 23:59, before
// the 00:30 train it has cancelled.
const LATE_EVENING_HOUR = 23;
// Trains run to a special timetable on these days in every year, whatever
// weekday the bank holiday moves to.
const FIXED_HOLIDAYS = new Set(["12-24", "12-25", "12-26", "01-01"]);

function serviceDay(now: Date): { year: number; month: number; day: number } {
  const wall = londonWallParts(now);
  const back = wall.hour < SERVICE_DAY_ROLLBACK_HOUR ? 1 : 0;
  const date = new Date(Date.UTC(wall.year, wall.month - 1, wall.day - back));
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() };
}

/** True when tonight's trains do not follow the weekday timetable. */
export function runsHolidayTimetable(now: Date): boolean {
  const { year, month, day } = serviceDay(now);
  const ymd = new Date(Date.UTC(year, month - 1, day)).toISOString().slice(0, 10);
  return FIXED_HOLIDAYS.has(ymd.slice(5)) || isBankHoliday(ymd) === true;
}

export type LineClosures = {
  /** Lines with no last train tonight. */
  tonight: Set<string>;
  /** Lines whose next timetabled trains are not running. */
  now: Set<string>;
};

export function lineClosures(
  statuses: readonly LastTrainLineStatus[] | null,
  now: Date,
): LineClosures {
  const closures: LineClosures = { tonight: new Set(), now: new Set() };
  const { year, month, day } = serviceDay(now);
  const lateEvening = londonWallTimeToUtcMs(year, month, day, LATE_EVENING_HOUR);
  const at = now.getTime();
  for (const line of statuses ?? []) {
    if (!line.id) continue;
    for (const status of line.lineStatuses ?? []) {
      if (status.statusSeverity !== PLANNED_CLOSURE) continue;
      for (const period of status.validityPeriods ?? []) {
        const from = Date.parse(period.fromDate ?? "");
        const to = Date.parse(period.toDate ?? "");
        if (!Number.isFinite(from) || !Number.isFinite(to)) continue;
        const coversLateEvening = from <= lateEvening && to > lateEvening;
        if (coversLateEvening) closures.tonight.add(line.id);
        if (from <= at && (to > at || coversLateEvening)) closures.now.add(line.id);
      }
    }
  }
  return closures;
}

/**
 * True when every TfL line at the station is shut tonight. National Rail lines
 * share some stations but are not ours to answer for. A line TfL gave no status
 * for could be running, so it keeps the answer false.
 */
export function everyTflLineClosed(
  lineIds: readonly string[],
  statuses: readonly LastTrainLineStatus[] | null,
  closures: LineClosures,
): boolean {
  const modes = new Map((statuses ?? []).map((line) => [line.id, line.modeName]));
  const tflLines = lineIds.filter((id) => modes.get(id) !== "national-rail");
  return tflLines.length > 0 && tflLines.every((id) => closures.tonight.has(id));
}
