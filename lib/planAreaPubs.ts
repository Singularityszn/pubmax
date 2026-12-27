// The create sheet's area step: the pubs an area offers, a short walk apart and
// cheapest listed pint first, and the route a "Suggest a route" tap makes. Pure,
// so the cards, the small map, the list and the tests agree.

import { currencyForVenueId } from "@/lib/formatGbp";
import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { haversineKm } from "@/lib/haversine";
import type { NightArea } from "@/lib/nightAreas";
import { nearestNeighbourOrder } from "@/lib/planAddMorePubs";
import type { PlanVenueOption } from "@/lib/planVenueOptions";
import { LONG_WALK_MINUTES, legMinutes } from "@/lib/routeLegs";
import { normalizeSearchText } from "@/lib/textSlug";
import { venueAreaClaim } from "@/lib/venueTruth";

const SUGGESTED_STOP_COUNT = 3;

export type PlanAreaPubs = {
  /** Pubs with a listed pint. The card prints this count. */
  pricedCount: number;
  /**
   * Listed pints first, cheapest first, then the pubs nearest the centre. A
   * listed pint that is a long walk from any listed pint before it waits until
   * after the listed pints that are not, so the first pubs make a walkable
   * crawl. An area disc is up to about 5 km across.
   */
  pubs: PlanVenueOption[];
};

// Straight-line minutes on purpose. The plan's leg times come from
// OpenRouteService through /api/walk-route, a budgeted network call per route,
// and one area can need hundreds of pairs. data/pub_walk_pairs.json is
// server-only and holds only pairs within 1.6 km. So a leg near the 30 minute
// line can still show "Long walk" once the plan routes it on the street.
function walkableFirst(pubs: readonly PlanVenueOption[]): PlanVenueOption[] {
  const walk: PlanVenueOption[] = [];
  const later: PlanVenueOption[] = [];
  for (const pub of pubs) {
    const close = walk.every((taken) => legMinutes(haversineKm([taken.lng!, taken.lat!], [pub.lng!, pub.lat!])) <= LONG_WALK_MINUTES);
    (close ? walk : later).push(pub);
  }
  return [...walk, ...later];
}

/** Area slug to its priced pubs. */
export type PlanAreaPricedCounts = Record<string, number>;

/** Every area's pubs, keyed by area slug. A pub belongs to the one area that claims its place. */
export function planAreaPubs(
  pubs: readonly PlanVenueOption[],
  areas: readonly NightArea[],
): Map<string, PlanAreaPubs> {
  const byArea = new Map<string, Array<{ pub: PlanVenueOption; km: number }>>();
  for (const pub of pubs) {
    if (pub.lat === undefined || pub.lng === undefined) continue;
    const claim = venueAreaClaim({ latitude: pub.lat, longitude: pub.lng }, areas);
    if (claim.relation === "unplaced") continue;
    const rows = byArea.get(claim.area.slug) ?? [];
    rows.push({ pub, km: claim.distanceKm });
    byArea.set(claim.area.slug, rows);
  }
  return new Map(areas.map((area) => {
    const rows = (byArea.get(area.slug) ?? []).sort((left, right) => {
      const leftPence = left.pub.listedPint?.pence;
      const rightPence = right.pub.listedPint?.pence;
      if (leftPence !== undefined && rightPence !== undefined) {
        return leftPence - rightPence || left.pub.name.localeCompare(right.pub.name);
      }
      if (leftPence !== undefined || rightPence !== undefined) return leftPence !== undefined ? -1 : 1;
      return left.km - right.km || left.pub.name.localeCompare(right.pub.name);
    });
    const priced = rows.filter((row) => row.pub.listedPint).map((row) => row.pub);
    return [area.slug, {
      pricedCount: priced.length,
      pubs: [...walkableFirst(priced), ...rows.filter((row) => !row.pub.listedPint).map((row) => row.pub)],
    }];
  }));
}

/** The area's first three listed pints, walked from the cheapest to the nearest next. Empty when no pub has a listed pint. */
export function planAreaSuggestedRoute(areaPubs: readonly PlanVenueOption[]): PlanVenueOption[] {
  const cheapest = areaPubs.filter((pub) => pub.listedPint).slice(0, SUGGESTED_STOP_COUNT);
  return nearestNeighbourOrder(cheapest, (pub) => pub);
}

const NIGHT_AROUND_WALK_MINUTES = 12;

function pubsKm(left: PlanVenueOption, right: PlanVenueOption): number {
  return haversineKm([left.lng!, left.lat!], [right.lng!, right.lat!]);
}

/**
 * Some pubs are listed under two ids that no alias links, so a night never
 * offers one name twice. Two pubs on exactly one point share a rough placement,
 * so the walk between them is not known.
 */
function clashes(left: PlanVenueOption, right: PlanVenueOption): boolean {
  return canonicalBundledVenueId(left.id) === canonicalBundledVenueId(right.id)
    || normalizeSearchText(left.name) === normalizeSearchText(right.name)
    || pubsKm(left, right) === 0;
}

/**
 * The two pubs that turn one chosen pub into a night, in walking order. Each is
 * a short walk from the first pub and from the other. The cheapest listed pints
 * come first, then the nearest pubs. `byPrice` is false for a plan that is not
 * about pints. Empty unless there are two.
 */
export function planNightAround(first: PlanVenueOption, pubs: readonly PlanVenueOption[], byPrice: boolean): PlanVenueOption[] {
  if (first.lat === undefined || first.lng === undefined) return [];
  const close = (left: PlanVenueOption, right: PlanVenueOption) =>
    legMinutes(pubsKm(left, right)) <= NIGHT_AROUND_WALK_MINUTES && !clashes(left, right);
  const pence = (pub: PlanVenueOption) => (byPrice ? pub.listedPint?.pence : undefined) ?? Number.MAX_SAFE_INTEGER;
  const currency = currencyForVenueId(first.id);
  const near = pubs.filter((pub) => (!byPrice || currencyForVenueId(pub.id) === currency)
    && pub.lat !== undefined && pub.lng !== undefined && close(first, pub))
    .sort((left, right) => pence(left) - pence(right) || pubsKm(first, left) - pubsKm(first, right));
  for (const [index, pick] of near.entries()) {
    const other = near.slice(index + 1).find((pub) => close(pick, pub));
    if (other) return nearestNeighbourOrder([first, pick, other], (pub) => pub).slice(1);
  }
  return [];
}

/** Where each pub sits on the small map, as a share of its width and height. One scale both ways, so the shape is true. */
export function planAreaMapPoints(
  pubs: readonly PlanVenueOption[],
  frame: { width: number; height: number; pad: number },
): Map<string, { x: number; y: number }> {
  const placed = pubs.flatMap((pub) => pub.lat === undefined || pub.lng === undefined ? [] : [{ id: pub.id, lat: pub.lat, lng: pub.lng }]);
  if (placed.length === 0) return new Map();
  const midLat = placed.reduce((sum, pub) => sum + pub.lat, 0) / placed.length;
  const east = (lng: number) => lng * Math.cos((midLat * Math.PI) / 180);
  const xs = placed.map((pub) => east(pub.lng));
  const ys = placed.map((pub) => pub.lat);
  const minX = Math.min(...xs);
  const maxY = Math.max(...ys);
  const spanX = Math.max(...xs) - minX;
  const spanY = maxY - Math.min(...ys);
  const innerWidth = frame.width - frame.pad * 2;
  const innerHeight = frame.height - frame.pad * 2;
  const scale = Math.min(spanX > 0 ? innerWidth / spanX : Infinity, spanY > 0 ? innerHeight / spanY : Infinity);
  return new Map(placed.map((pub) => {
    const x = Number.isFinite(scale) ? frame.pad + (innerWidth - spanX * scale) / 2 + (east(pub.lng) - minX) * scale : frame.width / 2;
    const y = Number.isFinite(scale) ? frame.pad + (innerHeight - spanY * scale) / 2 + (maxY - pub.lat) * scale : frame.height / 2;
    return [pub.id, { x: (x / frame.width) * 100, y: (y / frame.height) * 100 }];
  }));
}
