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

  const target = pubClusterExpansionZoom(current, expansion, source.getClusterOptions().clusterMaxZoom);
  if (target === null) return;
  // The previous move can reach this zoom while the latest tap waits for the worker.
  const zoom = Math.max(target, map.getZoom());
  cinematic({ center, zoom, duration: 700 }, "cluster", "user", token);
}
