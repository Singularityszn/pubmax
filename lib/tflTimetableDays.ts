import { isBankHoliday } from "@/lib/lastOrders";
import { SERVICE_DAY_ROLLBACK_HOUR } from "@/lib/tfl";

// TfL can return an ordinary timetable for a holiday with reduced or no service.
// Keep the festive dates even when the bank holiday moves to a substitute day.
const DAYS_OFF_THE_TIMETABLE: ReadonlySet<string> = new Set(["12-24", "12-25", "12-26", "01-01"]);

export function holidayTimetableNote(operator: string, mode: string): string {
  return `Holiday timetable. Check ${operator} for tonight's last ${mode}.`;
}

export const HOLIDAY_TIMETABLE_NOTE = holidayTimetableNote("TfL", "train");

/**
 * Whether the normal timetable covers this service day. `londonWall` has London wall-clock local fields.
 * `alsoOff` names more "MM-DD" days for a network outside London.
 */
export function tflTimetableApplies(londonWall: Date, alsoOff: readonly string[] = []): boolean {
  const day = new Date(londonWall.getTime());
  if (day.getHours() < SERVICE_DAY_ROLLBACK_HOUR) day.setDate(day.getDate() - 1);
  const pad = (value: number) => String(value).padStart(2, "0");
  const monthDay = `${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
  return (
    !DAYS_OFF_THE_TIMETABLE.has(monthDay) &&
    !alsoOff.includes(monthDay) &&
    isBankHoliday(`${day.getFullYear()}-${monthDay}`) !== true
  );
}
