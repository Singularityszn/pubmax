import type { Route } from "next";
import { londonNightServiceDate } from "@/lib/nightServiceDay";
import type { OutDate, OutDay } from "@/lib/out/types";

/** Nights after tonight that a visitor can choose. */
const NIGHTS_AFTER_TONIGHT = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

const WEEKDAY = new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short" });

/** Tonight's service date, then each of the next seven. */
export function outDates(now: number): OutDate[] {
  const tonight = londonNightServiceDate(now).getTime();
  return Array.from({ length: NIGHTS_AFTER_TONIGHT + 1 }, (_, offset) =>
    new Date(tonight + offset * DAY_MS).toISOString().slice(0, 10) as OutDate);
}

export function parseOutDate(value: string | null | undefined, now: number): OutDate | null {
  return outDates(now).find((date) => date === value) ?? null;
}

/** Plan consumes a London wall time once. Tonight keeps the planner's live default. */
export function nightPlanHref(day: OutDate | null, now: number, href: Route = "/plan"): Route {
  if (!day || day <= outDates(now)[0]!) return href;
  return `${href}${href.includes("?") ? "&" : "?"}start=${day}T18:00` as Route;
}

export function isOutDate(day: OutDay): day is OutDate {
  return day !== "today" && day !== "tomorrow" && day !== "weekend";
}

/** "Tonight", "Tomorrow", then "Mon 4". */
export function outDateLabel(date: OutDate, now: number): string {
  const offset = outDates(now).indexOf(date);
  if (offset === 0) return "Tonight";
  if (offset === 1) return "Tomorrow";
  return `${WEEKDAY.format(new Date(date))} ${Number(date.slice(8))}`;
}
