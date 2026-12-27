// Add more pubs: the builder's list of pubs to add, nearest to the last stop
// first, and the route order an add leaves behind. Pure, so the list, the
// route and the tests agree.

import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { haversineKm } from "@/lib/haversine";
import { LATE_PLAN_FINISH_HOUR, parseLondonInput } from "@/lib/planIntake";
import { walkMinutesBetween, type MeasuredLegMinutes, type RouteViewStop } from "@/lib/planRouteView";
import { legMinutes } from "@/lib/routeLegs";

type Point = { lat?: number; lng?: number };
type Pub = Point & { id: string; name: string; address?: string; locality?: string; borough?: string };

const ADD_MORE_PUBS_NEAR_MINUTES = 30;
const LIST_LIMIT = 40;
const MINUTES_AT_EACH_PUB = 25;

function normalizePubSearch(value: string): string {
  return value.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/['’‘.]/g, "").replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
}

/** Every searched word appears in the pub's text, whatever the punctuation. */
function pubSearchMatches(query: string, text: string): boolean {
  const words = normalizePubSearch(query).split(" ").filter(Boolean);
  if (words.length === 0) return true;
  const haystack = normalizePubSearch(text);
  const squashed = haystack.replace(/ /g, "");
  return words.every((word) => haystack.includes(word)) || squashed.includes(words.join(""));
}

function kmBetween(from: Point, to: Point): number | null {
  if (from.lat === undefined || from.lng === undefined || to.lat === undefined || to.lng === undefined) return null;
  return haversineKm([from.lng, from.lat], [to.lng, to.lat]);
}

/** The walk along the route: each measured leg, else a straight-line estimate. Null when a leg has no place. */
export function routeWalkMinutes<T extends RouteViewStop>(
  stops: readonly T[],
  place: (stop: T) => Point | undefined,
  measured: MeasuredLegMinutes,
): number | null {
  let total = 0;
  for (let index = 1; index < stops.length; index += 1) {
    const from = stops[index - 1]!;
    const to = stops[index]!;
    const measuredLeg = walkMinutesBetween(from, to, measured);
    const straight = measuredLeg === null ? kmBetween(place(from) ?? {}, place(to) ?? {}) : null;
    if (measuredLeg === null && straight === null) return null;
    total += measuredLeg ?? legMinutes(straight!);
  }
  return total;
}

/** `walkMinutes` is null with no last stop to walk from: the list is then a search alone. */
export type AddMorePubsRow<T extends Pub> = { pub: T; walkMinutes: number | null };

/** Pubs not yet on the route, nearest to the last stop first, split at a 30 minute walk. */
export function addMorePubsList<T extends Pub>(
  pubs: readonly T[],
  lastStop: Point | undefined,
  chosen: ReadonlySet<string>,
  query: string,
): { near: AddMorePubsRow<T>[]; far: AddMorePubsRow<T>[] } {
  const chosenIds = new Set([...chosen].map(canonicalBundledVenueId));
  const rows = pubs.flatMap((pub) => {
    if (chosenIds.has(canonicalBundledVenueId(pub.id))) return [];
    const km = lastStop ? kmBetween(lastStop, pub) : null;
    if (lastStop ? km === null : !normalizePubSearch(query)) return [];
    if (!pubSearchMatches(query, [pub.name, pub.address, pub.locality, pub.borough].filter(Boolean).join(" "))) return [];
    return [{ pub, km }];
  }).sort((left, right) => (left.km ?? 0) - (right.km ?? 0) || left.pub.name.localeCompare(right.pub.name))
    .slice(0, LIST_LIMIT)
    .map(({ pub, km }) => ({ pub, walkMinutes: km === null ? null : legMinutes(km) }));
  return {
    near: rows.filter((row) => row.walkMinutes === null || row.walkMinutes <= ADD_MORE_PUBS_NEAR_MINUTES),
    far: rows.filter((row) => row.walkMinutes !== null && row.walkMinutes > ADD_MORE_PUBS_NEAR_MINUTES),
  };
}

/**
 * The route from its first stop, always walking on to the nearest stop not yet
 * visited. Stops with no place keep their order at the end.
 */
export function nearestNeighbourOrder<T>(stops: readonly T[], place: (stop: T) => Point | undefined): T[] {
  const [first, ...rest] = stops;
  if (first === undefined) return [];
  const placed = rest.filter((stop) => {
    const point = place(stop);
    return point?.lat !== undefined && point.lng !== undefined;
  });
  const unplaced = rest.filter((stop) => !placed.includes(stop));
  const order = [first];
  let current = place(first);
  while (placed.length > 0) {
    let best = 0;
    if (current?.lat !== undefined && current.lng !== undefined) {
      const from = current;
      const distance = (stop: T) => kmBetween(from, place(stop)!) ?? Number.MAX_VALUE;
      placed.forEach((stop, index) => { if (distance(stop) < distance(placed[best]!)) best = index; });
    }
    const [next] = placed.splice(best, 1);
    order.push(next!);
    current = place(next!);
  }
  return [...order, ...unplaced];
}

function hoursAndMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ""}`;
}

function clockLabel(hour: number, minute: number): string {
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve}${minute ? `:${String(minute).padStart(2, "0")}` : ""} ${hour < 12 ? "am" : "pm"}`;
}

/**
 * An honest note for a long route: about 25 minutes at each pub plus the walk,
 * against a night that runs to 11 pm, or to 2 am for a start after 11 pm.
 * Null when the route fits.
 */
export function planLongRouteNote(input: { walkMinutes: number; stopCount: number; startInput: string }): string | null {
  const start = parseLondonInput(input.startInput);
  if (!start || input.stopCount < 2) return null;
  const startMinutes = start.hour * 60 + start.minute;
  const late = start.hour >= 23 || start.hour < 5;
  const endMinutes = late ? (24 + LATE_PLAN_FINISH_HOUR) * 60 : 23 * 60;
  const available = endMinutes - (start.hour < 5 ? startMinutes + 24 * 60 : startMinutes);
  const needed = input.walkMinutes + input.stopCount * MINUTES_AT_EACH_PUB;
  if (needed <= available) return null;
  return `With about ${MINUTES_AT_EACH_PUB} min at each pub and ${hoursAndMinutes(input.walkMinutes)} on foot, this route needs ${hoursAndMinutes(needed)}. `
    + `From ${clockLabel(start.hour, start.minute)} that runs past ${late ? clockLabel(LATE_PLAN_FINISH_HOUR, 0) : "11 pm"}. Remove a stop or start earlier.`;
}
