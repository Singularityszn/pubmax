import { discardBody } from "@/lib/responseBody";
import { haversineKm } from "@/lib/haversine";
import { AREA_VIEW_KM } from "@/lib/mapViewReach";
import type { NameAt } from "@/lib/placeNameCells";
import { cells } from "@/public/data/uk_place_names/index.json";

/** `[name, lat, lng, reach in km]`, and a trailing 1 for an area of a big city. */
export type PlaceNameRow = readonly [name: string, lat: number, lng: number, reachKm: number, area?: 1];

/** Past this, a view holds several towns and the biggest one names it. */
const TOWN_VIEW_KM = 8;
/** Past this, a view shows a region and no town owns it. */
const REGION_VIEW_KM = 60;
/** How near the middle of a view a place must sit to name it from outside its own reach. */
const CENTRAL_SHARE = 0.4;

/**
 * What the place under a point is called, or null when none is close enough.
 * `viewKm` is how far the view reaches from its centre. A place names a view it
 * covers, or one it sits near the middle of. Nothing else is close.
 */
export function localPlaceName(
  rows: readonly PlaceNameRow[],
  [lng, lat]: readonly [number, number],
  viewKm: number,
  { areas = true }: { areas?: boolean } = {},
): string | null {
  if (!(viewKm <= REGION_VIEW_KM)) return null;
  let named: { name: string; rank: number } | null = null;
  let areaNamed: { name: string; km: number } | null = null;
  let townKm = Number.POSITIVE_INFINITY;
  for (const [name, placeLat, placeLng, reach, area] of rows) {
    if (area && (!areas || viewKm > AREA_VIEW_KM)) continue;
    const km = haversineKm([lng, lat], [placeLng, placeLat]);
    if (km > reach && (area || km > viewKm * CENTRAL_SHARE)) continue;
    if (area) {
      if (!areaNamed || km < areaNamed.km) areaNamed = { name, km };
      continue;
    }
    townKm = Math.min(townKm, km);
    // Lowest wins: the place this point sits deepest in, or the biggest in a wide view.
    const rank = viewKm > TOWN_VIEW_KM ? -reach : km / reach;
    if (!named || rank < named.rank) named = { name, rank };
  }
  // In the middle of a city its own name says more than a quarter beside it.
  if (areaNamed && areaNamed.km < townKm) return areaNamed.name;
  return named?.name ?? null;
}

/** The names of one cell, ready to ask. A place in the open sea has no file. */
export async function readPlaceNames(cellId: string): Promise<NameAt> {
  if (!cells.includes(cellId)) return () => null;
  const response = await fetch(`/data/uk_place_names/${cellId}.json`);
  if (!response.ok) {
    discardBody(response);
    throw new Error(`HTTP ${response.status}`);
  }
  const rows = await response.json() as readonly PlaceNameRow[];
  return (center, viewKm, options) => localPlaceName(rows, center, viewKm, options);
}
