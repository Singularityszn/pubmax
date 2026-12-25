// When TfL's timetable cannot be believed. TfL keeps answering the normal
// weekday timetable while a line is shut and on public holidays, so a last train
// read from it alone can be a train that never runs. Pure: the caller passes the
// clock and the Line Status body.

import { clockMinutes } from "@/lib/clock";
import { isBankHoliday } from "@/lib/lastOrders";
import { londonWallParts, londonWallTimeToUtcMs } from "@/lib/londonWallTime";
import { londonDepartureInstant, SERVICE_DAY_ROLLBACK_HOUR, type LastTrain } from "@/lib/tfl";
import { isFullPlannedClosure, lineStatusesFromBody, type RawLineStatus } from "@/lib/tflDisruption";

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

export function normaliseLineStatuses(body: unknown): RawLineStatus[] | null {
  const lines = lineStatusesFromBody(body);
  if (!lines) return null;
  return lines.flatMap(({ id, name, modeName, lineStatuses }) => {
    if (
      typeof id !== "string" || !id.trim() ||
      typeof name !== "string" || !name.trim() ||
      typeof modeName !== "string" || !modeName.trim() ||
      !Array.isArray(lineStatuses)
    ) return [];
    const details = lineStatuses.flatMap((status) => {
      const { statusSeverity, statusSeverityDescription } = status ?? {};
      if (typeof statusSeverity !== "number" || typeof statusSeverityDescription !== "string" ||
          !statusSeverityDescription.trim()) return [];
      const validityPeriods = Array.isArray(status.validityPeriods)
        ? status.validityPeriods.filter((period) =>
            typeof period?.fromDate === "string" && typeof period.toDate === "string" &&
            Date.parse(period.fromDate) < Date.parse(period.toDate))
        : [];
      if (isFullPlannedClosure(statusSeverity) && !validityPeriods.length) return [];
      return [{ statusSeverity, statusSeverityDescription, validityPeriods }];
    });
    return [{ id, name, modeName, lineStatuses: details }];
  });
}

export function lineClosures(statuses: readonly RawLineStatus[] | null, now: Date) {
  const { year, month, day } = serviceDay(now);
  const lateEvening = londonWallTimeToUtcMs(year, month, day, LATE_EVENING_HOUR);
  const lines = new Map((statuses ?? []).map((line) => [line.id, line]));

  function cancelled(id: string, clock?: string): boolean {
    const line = lines.get(id);
    if (line?.modeName === "national-rail") return false;
    const closures = line?.lineStatuses?.filter((s) => isFullPlannedClosure(s.statusSeverity));
    if (!closures?.length) return false;
    const minutes = clock ? clockMinutes(clock) : LATE_EVENING_HOUR * 60;
    const hour = Math.floor(minutes / 60);
    const afterMidnight = hour < SERVICE_DAY_ROLLBACK_HOUR;
    const at = londonDepartureInstant(minutes, afterMidnight, now, afterMidnight ? hour + 24 : hour);
    return closures.some((status) =>
      status.validityPeriods?.some((period) => {
        const from = Date.parse(period.fromDate ?? "");
        const to = Date.parse(period.toDate ?? "");
        return (from <= at && at < to) || (at > lateEvening && from <= lateEvening && lateEvening < to);
      }),
    );
  }

  function everyTflLineClosed(ids: readonly string[], trains: readonly (LastTrain | null)[]): boolean {
    const tfl = ids.filter((id) => lines.get(id)?.modeName !== "national-rail");
    return tfl.length > 0 && tfl.every((id) => cancelled(id, trains.find((train) => train?.lineId === id)?.clock));
  }

  return { cancelled, everyTflLineClosed };
}
