import "server-only";

import { canonicalBorough } from "@/lib/boroughs";
import type { BoroughBounds } from "@/lib/queryBoroughBounds";
import { boundsFromCoords, type LngLat } from "@/lib/routeMiniMap";

export function mapBoroughBounds(rows: readonly unknown[]): BoroughBounds[] {
  const byBorough = new Map<string, LngLat[]>();
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const { borough, lng, lat } = row as Record<string, unknown>;
    if (typeof borough !== "string" ||
        typeof lng !== "number" || !Number.isFinite(lng) || Math.abs(lng) > 180 ||
        typeof lat !== "number" || !Number.isFinite(lat) || Math.abs(lat) > 90) continue;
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
