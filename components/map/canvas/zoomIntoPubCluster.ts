import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import { nextCameraRequestToken } from "@/lib/cameraIntent";
import { CLUSTER_MAX_ZOOM } from "@/lib/mapClusterSource";
import type { useMapCamera } from "./useMapCamera";

export async function zoomIntoPubCluster(
  map: MapLibreMap,
  clusterId: number,
  center: [number, number],
  cinematic: ReturnType<typeof useMapCamera>["cinematic"],
) {
  const source = map.getSource<GeoJSONSource>("pubs");
  if (!source) return;
  const token = nextCameraRequestToken();
  let expansion: number;
  try {
    expansion = await source.getClusterExpansionZoom(clusterId);
  } catch {
    // The cluster can disappear while the worker is updating its index.
    return;
  }
  if (map.getSource("pubs") !== source) return;

  // Loading more pubs can give the tapped cluster's ID a different meaning.
  // A tap can only go in, and all clusters split by the first unclustered zoom.
  const next = Math.floor(map.getZoom()) + 1;
  const limit = CLUSTER_MAX_ZOOM + 1;
  if (next > limit) return;
  const zoom = expansion >= next && expansion <= limit ? expansion : next;
  cinematic({ center, zoom, duration: 700 }, "cluster", "user", token);
}
