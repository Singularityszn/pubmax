// The areas a zoomed-out map lists beside its bubbles, each with its lowest
// listed pint. They come from the overview the map draws (lib/ukBaseOverview.ts).

import { haversineKm } from "@/lib/haversine";
import type { UkBaseOverviewPoint } from "@/lib/ukBaseOverview";
import type { UkBaseStreamStatus } from "@/lib/ukBasePubs";

export type MapPriceArea = { name: string; lat: number; lng: number; pence: number; priced: number };

/** Rows a list draws. The areas are ranked, so these are the cheapest. */
const MAP_PRICE_AREA_LIMIT = 40;
/** Two cells with one town name this close are one area. Newport is a town in three counties. */
const SAME_AREA_KM = 40;
/** Past this distance a city's pubs are not an answer about the place the map shows. */
export const CITY_PUBS_REACH_KM = 50;

/** The city's items in view, or none when every one is far from the map centre. */
export function withinReachOfCentre<T>(
  items: T[],
  center: [number, number] | null,
  lngLat: (item: T) => [number, number],
): T[] {
  if (!center || items.length === 0) return items;
  return items.some((item) => haversineKm(center, lngLat(item)) <= CITY_PUBS_REACH_KM) ? items : [];
}

/**
 * A drink or feature filter suspends the UK layer. The list then asks for zoom only when
 * matching city items are in view and all are out of reach. With no match, zoom cannot help.
 */
export function mapListBaseStatus(status: UkBaseStreamStatus, inView: number, inReach: number): UkBaseStreamStatus {
  return status === "suspended" && inView > 0 && inReach === 0 ? "zoom_required" : status;
}

/** Every area with a listed pint among the points in view, cheapest first. */
export function mapPriceAreas(points: readonly UkBaseOverviewPoint[]): MapPriceArea[] {
  const areas: MapPriceArea[] = [];
  const cheapestFirst = points
    .flatMap(({ lat, lng, pint }) => pint ? [{ name: pint.area, lat, lng, pence: pint.pence, priced: pint.priced }] : [])
    .sort((a, b) => a.pence - b.pence || b.priced - a.priced || a.name.localeCompare(b.name));
  for (const next of cheapestFirst) {
    const same = areas.find((area) =>
      area.name === next.name && haversineKm([area.lng, area.lat], [next.lng, next.lat]) <= SAME_AREA_KM);
    if (same) same.priced += next.priced;
    else areas.push(next);
  }
  return areas;
}

export function shownMapPriceAreas(areas: readonly MapPriceArea[]): readonly MapPriceArea[] {
  return areas.slice(0, MAP_PRICE_AREA_LIMIT);
}

export function mapPriceAreasStatus(total: number): string {
  if (total > MAP_PRICE_AREA_LIMIT) return `Cheapest ${MAP_PRICE_AREA_LIMIT} of ${total} areas in view`;
  return `${total} ${total === 1 ? "area" : "areas"} in view, cheapest first`;
}
