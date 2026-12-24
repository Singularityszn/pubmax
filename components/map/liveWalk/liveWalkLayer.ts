import type * as maplibregl from "maplibre-gl";

import { addSceneLayer } from "@/components/map/canvas/addSceneLayer";
import { ROUTE_CASING_WIDTH, ROUTE_LINE_WIDTH } from "@/components/map/canvas/buildScene";
import { readTokens } from "@/components/map/canvas/tokens";
import type { LngLat } from "@/lib/walkRoute";

const SOURCE = "live-walk";
const LAYERS = ["live-walk-casing", "live-walk-line", "live-walk-estimate"] as const;
/** The walk lies under the reader's own dot, and so under every pin. */
const ABOVE = "user-location-accuracy";

function lines(path: readonly LngLat[] | null, estimate: boolean): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: path && path.length >= 2
      ? [{ type: "Feature", properties: { estimate }, geometry: { type: "LineString", coordinates: [...path] } }]
      : [],
  };
}

/** Same look as the crawl route: solid on its own edge, or thin and dashed for an estimate. */
export function drawLiveWalk(map: maplibregl.Map, path: readonly LngLat[] | null, estimate: boolean): void {
  // Before the style is up, `style.load` draws it.
  if (!map.style || !map.getLayer(ABOVE)) return;
  const data = lines(path, estimate);
  const source = map.getSource<maplibregl.GeoJSONSource>(SOURCE);
  if (source) {
    source.setData(data);
    return;
  }
  const tokens = readTokens();
  const dark = document.documentElement.dataset.theme === "dark";
  const layout = { "line-cap": "round", "line-join": "round" } as const;
  const routed: maplibregl.FilterSpecification = ["==", ["get", "estimate"], false];
  map.addSource(SOURCE, { type: "geojson", data });
  addSceneLayer(map, { id: LAYERS[0], type: "line", source: SOURCE, filter: routed, layout,
    paint: { "line-color": dark ? tokens.inkDeep : tokens.paper, "line-width": ROUTE_CASING_WIDTH, "line-opacity": 0.95 } }, ABOVE);
  addSceneLayer(map, { id: LAYERS[1], type: "line", source: SOURCE, filter: routed, layout,
    paint: { "line-color": tokens.routeLine, "line-width": ROUTE_LINE_WIDTH } }, ABOVE);
  addSceneLayer(map, { id: LAYERS[2], type: "line", source: SOURCE, filter: ["==", ["get", "estimate"], true],
    paint: { "line-color": tokens.routeLine, "line-width": 2.5, "line-dasharray": [2, 2] } }, ABOVE);
}

export function removeLiveWalk(map: maplibregl.Map): void {
  try {
    for (const id of LAYERS) if (map.getLayer(id)) map.removeLayer(id);
    if (map.getSource(SOURCE)) map.removeSource(SOURCE);
  } catch {
    // The map may already be gone.
  }
}
