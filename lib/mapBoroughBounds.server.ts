import "server-only";

import { canonicalBorough } from "@/lib/boroughs";
import { getCity, pointInCityBounds } from "@/lib/cities";
import type { BoroughBounds } from "@/lib/queryBoroughBounds";
import { boundsFromCoords, type LngLat } from "@/lib/routeMiniMap";

export function mapBoroughBounds(rows: readonly unknown[]): BoroughBounds[] {
  const london = getCity("london");
  const byBorough = new Map<string, LngLat[]>();
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const { borough, lng, lat } = row as Record<string, unknown>;
    if (typeof borough !== "string" || typeof lng !== "number" ||
        typeof lat !== "number" || !pointInCityBounds(lat, lng, london)) continue;
    const name = canonicalBorough({ primaryBorough: borough });
    if (!name) continue;
    const points = byBorough.get(name) ?? [];
    points.push([lng, lat]);
    byBorough.set(name, points);
  }
  const results: BoroughBounds[] = [];
  for (const [name, points] of byBorough) {
    const bounds = boundsFromCoords(points);
    if (bounds) results.push([name, bounds.minLng, bounds.minLat, bounds.maxLng, bounds.maxLat]);
  }
  return results;
}
