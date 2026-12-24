import type { SavedPlanSummary } from "@/lib/authorCrawlList";
import { isDefaultPlanTitle } from "@/lib/planTitles";

type NightDate = { day: string; month: string; time: string; line: string; long: string };

const LONDON = "Europe/London";
/** The no-break space keeps the dot on the line it ends. */
const DOT = "\u00a0· ";

function yearIn(time: number): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: LONDON, year: "numeric" }).format(time);
}

/** The London date of a night. It names the year only when that is not the year of `now`. */
function nightDate(startTime: string, now: number): NightDate | null {
  const start = Date.parse(startTime);
  if (!Number.isFinite(start)) return null;
  const part = (options: Intl.DateTimeFormatOptions, type: Intl.DateTimeFormatPartTypes) =>
    new Intl.DateTimeFormat("en-GB", { timeZone: LONDON, ...options }).formatToParts(start).find((entry) => entry.type === type)?.value ?? "";
  const weekday = part({ weekday: "short" }, "weekday");
  const day = part({ day: "numeric" }, "day");
  const month = part({ month: "short" }, "month").slice(0, 3);
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: LONDON, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(start);
  const year = yearIn(start) === yearIn(now) ? "" : ` ${yearIn(start)}`;
  return {
    day, month, time,
    line: `${weekday} ${day} ${month}${year}`,
    long: `${part({ weekday: "long" }, "weekday")} ${day} ${part({ month: "long" }, "month")}${year}`,
  };
}

function routeName({ stops, stopCount }: SavedPlanSummary): string | null {
  const first = stops[0]?.name;
  if (!first) return null;
  const last = stops.length > 1 && stops.length === stopCount ? stops[stops.length - 1]!.name : null;
  return last ? `${first} to ${last}` : first;
}

type SavedNight = {
  name: string;
  /** The date, time and stop count, less any part the name already says. */
  when: string;
  /** The route under a title that stays. */
  route: string | null;
  date: NightDate | null;
  /** The route's own shape, only when every stop has a place. */
  shape: [number, number][] | null;
  /** The first and the last stop that have a photo, at most two. */
  photos: string[];
};

/**
 * What one saved crawl says about itself. A known default title gives way to
 * the route, then to the date. Every other title stays.
 */
export function savedNight(plan: SavedPlanSummary, now: number): SavedNight {
  const route = routeName(plan);
  const date = nightDate(plan.startTime, now);
  const points = plan.stops.flatMap(({ point }) => point ? [point] : []);
  const photos = plan.stops.flatMap(({ photo }) => photo ? [photo] : []);
  const stops = plan.stopCount > 0 ? `${plan.stopCount}\u00a0${plan.stopCount === 1 ? "stop" : "stops"}` : null;
  const titled = !isDefaultPlanTitle(plan.title);
  const named = titled ? plan.title : route;
  return {
    name: named ?? date?.long ?? plan.title,
    when: [named ? date?.line : null, date?.time ?? "Time to be confirmed", stops].filter(Boolean).join(DOT),
    route: titled ? route : null,
    date,
    shape: points.length > 1 && points.length === plan.stopCount ? points : null,
    photos: photos.length > 1 ? [photos[0]!, photos[photos.length - 1]!] : photos,
  };
}
