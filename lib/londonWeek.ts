import { DAY_MS } from "@/lib/dayMs";

/** Monday-based week of a London calendar day. The Unix epoch was a Thursday. */
export function londonWeekOfDay(day: string): number {
  const dayNumber = Date.parse(`${day}T00:00:00Z`) / DAY_MS;
  return Math.floor((dayNumber + 3) / 7);
}
