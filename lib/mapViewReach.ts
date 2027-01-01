import { haversineKm } from "@/lib/haversine";
import type { MapBounds } from "@/lib/slimShards";

/** A view this tight can sit inside one part of a city. */
export const AREA_VIEW_KM = 2.5;

export function boundsAreUsable(bounds: MapBounds): boolean {
  return [bounds.west, bounds.east, bounds.south, bounds.north].every((edge) =>
    Number.isFinite(edge),
  );
}

/** Half the visible diagonal: how far the view reaches from its own centre. */
export function viewReachKm(center: [number, number], bounds: MapBounds): number {
  return Math.max(
    haversineKm(center, [bounds.west, bounds.north]),
    haversineKm(center, [bounds.east, bounds.north]),
    haversineKm(center, [bounds.west, bounds.south]),
    haversineKm(center, [bounds.east, bounds.south]),
  );
}
