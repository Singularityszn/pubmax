/**
 * Map "Open now" filter with honest unknown handling.
 *
 * Hours come from the first-party Wetherspoon directory match only (name +
 * distance). Pubs we cannot evaluate stay visible; only known-closed pubs drop.
 * No CityMCP bulk calls. No invented hours.
 */

import {
  localClock,
  openStateAtClock,
  type WeeklyOpeningHours,
} from "@/lib/busyness";
import { DAY_MS } from "@/lib/dayMs";
import { londonDayKey, londonMsSinceMidnight } from "@/lib/londonHour";
import { datedHoursForPub, hoursOnDay } from "@/lib/wetherspoonsHours";
import { openingHoursAreFresh } from "@/lib/planRouteEvidence";
import type { WetherspoonsPub } from "@/lib/wetherspoonsDirectory";
import {
  wetherspoonsDirectoryMatcher,
  type WetherspoonsMatchVenue,
} from "@/lib/wetherspoonsMatch";

export type OpenNowState = boolean | "unknown";

/** Caption when the Open now filter is on. */
export const OPEN_NOW_FILTER_CAPTION =
  "Showing pubs we know are open. Pubs without hours stay visible.";

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];

function venueListedOpen(pub: WetherspoonsPub): boolean {
  return !Array.isArray(pub.statuses)
    || pub.statuses.length === 0
    || pub.statuses.includes("Open");
}

/**
 * Open state for one directory row at `now`. Stale, unlisted, or hour-less
 * rows stay `"unknown"` so a map filter never invents a closure.
 */
export function openStateForWetherspoonsPub(
  pub: WetherspoonsPub | null | undefined,
  now: Date = new Date(),
  timeZone = "Europe/London",
): OpenNowState {
  if (!pub) return "unknown";
  if (!openingHoursAreFresh(pub.observedAt, now.getTime())) return "unknown";
  if (!venueListedOpen(pub)) return false;
  if (!Array.isArray(pub.regularOpeningTimes)) return "unknown";
  const weekly = pub.regularOpeningTimes.flatMap((row) => {
    if (
      typeof row.day_of_the_week !== "string"
      || typeof row.opening_time !== "string"
      || typeof row.closing_time !== "string"
    ) return [];
    const weekday = row.day_of_the_week.trim().toLowerCase();
    const startsAt = row.opening_time.trim();
    const endsAt = row.closing_time.trim();
    return WEEKDAYS.includes(weekday) && startsAt && endsAt
      ? [{ weekday, startsAt, endsAt }]
      : [];
  });
  if (!weekly.length) return "unknown";

  const londonDate = new Date(londonDayKey(now));
  const localDay = londonDate.getTime() / DAY_MS;
  const clock = timeZone === "Europe/London"
    ? { weekday: londonDate.getUTCDay(), minutes: Math.floor(londonMsSinceMidnight(now) / 60_000) }
    : localClock(now, timeZone);
  const dated = datedHoursForPub(pub);
  const hours: WeeklyOpeningHours = {};
  for (const offset of [0, -1]) {
    const day = (clock.weekday + offset + 7) % 7;
    const sessions = hoursOnDay(weekly, dated, localDay + offset, WEEKDAYS[day]!);
    if (sessions?.length) {
      hours[day] = sessions.map(({ startsAt, endsAt }) => ({ opens: startsAt, closes: endsAt }));
    }
  }
  return openStateAtClock(clock, hours);
}

/**
 * Per-venue open-state map for the filter pipeline. Venues without a trusted
 * match stay `"unknown"`.
 */
export function openNowStatesForVenues(
  venues: readonly WetherspoonsMatchVenue[],
  pubs: readonly WetherspoonsPub[],
  now: Date = new Date(),
): ReadonlyMap<string, OpenNowState> {
  const match = wetherspoonsDirectoryMatcher(pubs);
  return new Map(venues.map((venue) =>
    [venue.id, openStateForWetherspoonsPub(match(venue), now)]));
}
