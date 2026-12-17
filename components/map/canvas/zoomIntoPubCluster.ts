import type { GeoJSONSource, Map as MapLibreMap } from "maplibre-gl";
import { nextCameraRequestToken } from "@/lib/cameraIntent";
import { pubClusterExpansionZoom } from "./pinZoom";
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
  const current = map.getZoom();
  let expansion: number;
  try {
    expansion = await source.getClusterExpansionZoom(clusterId);
  } catch {
    // The cluster can disappear while the worker is updating its index.
    return;
  }
  if (map.getSource("pubs") !== source) return;

  const zoom = pubClusterExpansionZoom(current, expansion, source.getClusterOptions().clusterMaxZoom);
  if (zoom === null || zoom <= map.getZoom()) return;
  cinematic({ center, zoom, duration: 700 }, "cluster", "user", token);
}
