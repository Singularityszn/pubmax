import { londonDayKey } from "@/lib/londonHour";

/** The window every regional cheapest, average and median outside London reads. The Pint Index keeps its own 30 days. */
export const REGIONAL_PRICE_WINDOW_DAYS = 90;

/** The first London day inside a window of `days` that ends today, today included across clock changes. */
export function regionalWindowFirstDay(now: number, days: number): string {
  return new Date(Date.parse(londonDayKey(now)) - (days - 1) * 86_400_000).toISOString().slice(0, 10);
}
