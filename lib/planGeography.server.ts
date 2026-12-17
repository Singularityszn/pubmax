import "server-only";

import boundaries from "@/data/london_boroughs_simplified.json";
import { haversineKm } from "@/lib/haversine";
import type { BoroughBoundaryCollection } from "@/lib/londonBoroughClassifier";
import { boroughNameForPoint } from "@/lib/londonBoroughPoint.mjs";
import { nightAreaFocusCentre, nightAreaFocusShape, type NightAreaFocus } from "@/lib/nightAreaFocus";
import type { NightArea } from "@/lib/nightAreas";
import { planAreaContains } from "@/lib/planAreaHours";

type LngLat = readonly [number, number];

function ringContains(ring: readonly LngLat[], lng: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if ((yi > lat) !== (yj > lat) && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Apply the same geography to a held pub, stops, swaps and extra stops. */
export function planGeographyContains(
  area: NightArea,
  focus: NightAreaFocus | null | undefined,
  point: { lat: number; lng: number },
): boolean {
  if (!Number.isFinite(point.lat) || !Number.isFinite(point.lng)) return false;
  if (!focus) return planAreaContains(area, point);
  const shape = nightAreaFocusShape(focus);
  if (shape.kind === "borough") {
    return planAreaContains(area, point)
      && boroughNameForPoint(point.lat, point.lng, boundaries as BoroughBoundaryCollection) === shape.name;
  }
  if (shape.kind === "polygon") return ringContains(shape.ring, point.lng, point.lat);
  const centre = nightAreaFocusCentre(focus);
  return haversineKm([centre.lng, centre.lat], [point.lng, point.lat]) <= shape.radiusKm;
}
