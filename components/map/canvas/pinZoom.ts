import { CLUSTER_MAX_ZOOM } from "@/lib/mapClusterSource";

export const PIN_MIN_ZOOM = 12;

// Clusters cannot quote Wine as a pint. Let the priced symbols compete for
// space at the pin floor instead of hiding them behind count-only discs.
export function pubClusterMaxZoom(data: GeoJSON.FeatureCollection): number {
  return "pricedWine" in data && data.pricedWine === true ? PIN_MIN_ZOOM - 1 : CLUSTER_MAX_ZOOM;
}
