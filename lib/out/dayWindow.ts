import { londonDayKey } from "@/lib/londonHour";
import { isOutDate, outDates } from "@/lib/out/days";
import type { OutDay } from "@/lib/out/types";
import { londonEveningWindowForDate, londonServiceDayBounds, tonightServiceWindow } from "@/lib/whatsOn";

const DAY_MS = 24 * 60 * 60 * 1000;
// A service day opens at 16:00 and closes at 04:00, so a probe four hours in
// lands at 20:00 - far enough from either boundary that a DST shift cannot push
// it into the neighbouring day.
const EVENING_PROBE_MS = 4 * 60 * 60 * 1000;

export function outDayWindow(day: OutDay, now: number): { startMs: number; endMs: number } {
  if (day === "today" || day === outDates(now)[0]) return tonightServiceWindow(now);
  if (isOutDate(day)) {
    // A later day is the whole service day, 04:00 to 04:00 London.
    const night = londonEveningWindowForDate(day);
    const before = londonEveningWindowForDate(new Date(Date.parse(day) - DAY_MS).toISOString().slice(0, 10));
    if (!night || !before) throw new RangeError(`Unknown night ${day}`);
    return { startMs: before.endMs, endMs: night.endMs };
  }
  if (day === "tomorrow") {
    const today = londonServiceDayBounds(now);
    return tonightServiceWindow(Date.parse(today.end) + 1);
  }
  const today = tonightServiceWindow(now);
  const current = new Date(londonDayKey(today.startMs)).getUTCDay();
  // Friday, Saturday and Sunday evenings are THIS weekend; anything else looks
  // forward to the next Friday.
  const daysUntilFriday =
    current === 5 ? 0 : current === 6 ? -1 : current === 0 ? -2 : (5 - current + 7) % 7;
  // The two ends are resolved as SERVICE DAYS, not by adding raw days: Sunday's
  // evening closes at Monday 04:00, so a fixed three-day span leaves twelve
  // hours of Monday daytime under a chip that means Friday, Saturday and Sunday
  // nights - and a BST/GMT transition inside the span drifts a raw day by an
  // hour.
  const friday = tonightServiceWindow(today.startMs + daysUntilFriday * DAY_MS + EVENING_PROBE_MS);
  const sunday = tonightServiceWindow(friday.startMs + 2 * DAY_MS + EVENING_PROBE_MS);
  return { startMs: friday.startMs, endMs: sunday.endMs };
}
