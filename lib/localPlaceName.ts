import { haversineKm } from "@/lib/haversine";

/** `[name, lat, lng, reach in km]`, and a trailing 1 for an area of a big city. */
export type PlaceNameRow = readonly [name: string, lat: number, lng: number, reachKm: number, area?: 1];

/** A view this tight can sit inside one part of a city. */
export const AREA_VIEW_KM = 2.5;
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
