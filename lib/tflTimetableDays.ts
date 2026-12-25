import { isBankHoliday } from "@/lib/lastOrders";
import { SERVICE_DAY_ROLLBACK_HOUR } from "@/lib/tfl";

// TfL's timetable feed keeps printing the normal weekday on these dates. No
// train runs on Christmas Day, and the days around it finish early with no
// Night Tube, so a clock from the feed could leave somebody without a way home.
// Other bank holidays run a weekend service, also under the weekday's clocks.
const DAYS_OFF_THE_TIMETABLE: ReadonlySet<string> = new Set(["12-24", "12-25", "12-26", "01-01"]);

export const HOLIDAY_TIMETABLE_NOTE = "Holiday timetable. Check TfL for tonight's last train.";

/** Whether the normal timetable covers this service day. `londonWall` has London wall-clock local fields. */
export function tflTimetableApplies(londonWall: Date): boolean {
  const day = new Date(londonWall.getTime());
  if (day.getHours() < SERVICE_DAY_ROLLBACK_HOUR) day.setDate(day.getDate() - 1);
  const pad = (value: number) => String(value).padStart(2, "0");
  const monthDay = `${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
  return !DAYS_OFF_THE_TIMETABLE.has(monthDay) && isBankHoliday(`${day.getFullYear()}-${monthDay}`) !== true;
}
