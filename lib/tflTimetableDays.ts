import { isBankHoliday } from "@/lib/lastOrders";
import type { LastRideProviderId } from "@/lib/lastRide";
import { SERVICE_DAY_ROLLBACK_HOUR } from "@/lib/tfl";

// TfL can return an ordinary timetable for a holiday with reduced or no service.
// Keep the festive dates even when the bank holiday moves to a substitute day.
// On New Year's Eve the Tube runs through the night, past the ordinary last train.
const DAYS_OFF_THE_TIMETABLE: ReadonlySet<string> = new Set(["12-24", "12-25", "12-26", "12-31", "01-01"]);

export function holidayTimetableNote(operator: string, mode: string): string {
  return `Holiday timetable. Check ${operator} for tonight's last ${mode}.`;
}

export const HOLIDAY_TIMETABLE_NOTE = holidayTimetableNote("TfL", "train");

// Scottish dates in addition to the England and Wales calendar, including substitute days.
// https://www.gov.uk/bank-holidays#scotland
const EXTRA_SCOTTISH_HOLIDAYS = new Set([
  "2026-06-15", "2026-08-03",
  "2027-01-04", "2027-08-02",
  "2028-01-04", "2028-08-07",
  "2029-08-06",
]);

function serviceDay(londonWall: Date) {
  const day = new Date(londonWall.getTime());
  if (day.getHours() < SERVICE_DAY_ROLLBACK_HOUR) day.setDate(day.getDate() - 1);
  const pad = (value: number) => String(value).padStart(2, "0");
  const monthDay = `${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
  return { monthDay, ymd: `${day.getFullYear()}-${monthDay}` };
}

export function tflTimetableApplies(londonWall: Date): boolean {
  const { monthDay, ymd } = serviceDay(londonWall);
  return !DAYS_OFF_THE_TIMETABLE.has(monthDay) && isBankHoliday(ymd) !== true;
}

export function staticTimetableApplies(londonWall: Date, provider: LastRideProviderId): boolean {
  const { monthDay, ymd } = serviceDay(londonWall);
  if (DAYS_OFF_THE_TIMETABLE.has(monthDay)) return false;
  if (isBankHoliday(ymd) !== false) return false;
  if (provider !== "spt-subway") return true;
  return monthDay !== "01-02" && monthDay !== "11-30" && !EXTRA_SCOTTISH_HOLIDAYS.has(ymd);
}
