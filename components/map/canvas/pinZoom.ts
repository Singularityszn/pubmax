import { CLUSTER_MAX_ZOOM } from "@/lib/mapClusterSource";

export const PIN_MIN_ZOOM = 12;

// Clusters cannot quote Wine as a pint. Let the priced symbols compete for
// space at the pin floor instead of hiding them behind count-only discs.
export function pubClusterMaxZoom(data: GeoJSON.FeatureCollection): number {
  return "pricedWine" in data && data.pricedWine === true ? PIN_MIN_ZOOM - 1 : CLUSTER_MAX_ZOOM;
}

// A first tap can reach an old cluster ID while the opening tiles change.
// Only a zoom inside the remaining cluster levels can be its expansion.
export function pubClusterExpansionZoom(current: number, expansion: number): number {
  return expansion > current && expansion <= CLUSTER_MAX_ZOOM + 1
    ? expansion
    : Math.floor(current) + 1;
}
