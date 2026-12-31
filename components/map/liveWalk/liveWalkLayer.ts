import type * as maplibregl from "maplibre-gl";

import { addSceneLayer } from "@/components/map/canvas/addSceneLayer";
import { basemapLabelFloor, directionsLayers, doorDots } from "@/components/map/canvas/directionsLine";
import { readTokens } from "@/components/map/canvas/tokens";
import { doorFeature, doorStep, drawnWalkPath, nearestOnPath, type LngLat } from "@/lib/walkRoute";

const SOURCE = "live-walk";
const DONE = "live-walk-done";
const AHEAD = "live-walk-line";
const DOOR = "live-walk-door";

/** The street path behind the reader and the one still to walk. */
export type LiveWalkPath = { walked: readonly LngLat[]; ahead: readonly LngLat[] };

export function liveWalkLines(path: LiveWalkPath | null, pub: LngLat): GeoJSON.FeatureCollection {
  const parts = path ? [{ done: true, points: path.walked }, { done: false, points: path.ahead }] : [];
  const features = parts.map(({ done, points }) => ({ done, coordinates: drawnWalkPath(points) }))
    // At the very start the walked part is one point twice, which is no line.
    .filter(({ coordinates }) => coordinates.length >= 2)
    .map(({ done, coordinates }): GeoJSON.Feature => ({ type: "Feature", properties: { done }, geometry: { type: "LineString", coordinates } }));
  const ahead = path?.ahead ?? [];
  const end = ahead.at(-1);
  const street = end && nearestOnPath(end, drawnWalkPath(ahead));
  if (street && doorStep(street, pub) === "dots") features.push(doorFeature(street, pub));
  return { type: "FeatureCollection", features };
}

/** The same line as the crawl route. The part already walked turns grey. */
export function drawLiveWalk(map: maplibregl.Map, path: LiveWalkPath | null, pub: LngLat): void {
  // Before the style is up, `style.load` draws it.
  if (!map.style || !map.getLayer("user-location-accuracy")) return;
  const data = liveWalkLines(path, pub);
  const source = map.getSource<maplibregl.GeoJSONSource>(SOURCE);
  if (source) {
    source.setData(data);
    return;
  }
  const tokens = readTokens();
  const dark = document.documentElement.dataset.theme === "dark";
  map.addSource(SOURCE, { type: "geojson", data });
  const underLabels = basemapLabelFloor(map);
  for (const layer of [
    ...directionsLayers(DONE, SOURCE, tokens, dark, { filter: ["==", ["get", "done"], true], done: true }),
    ...directionsLayers(AHEAD, SOURCE, tokens, dark, { filter: ["==", ["get", "done"], false] }),
    doorDots(DOOR, SOURCE, tokens),
  ]) addSceneLayer(map, layer, underLabels);
}

export function removeLiveWalk(map: maplibregl.Map): void {
  try {
    for (const id of [DONE, AHEAD]) {
      for (const layer of [`${id}-casing`, `${id}-edge`, id]) if (map.getLayer(layer)) map.removeLayer(layer);
    }
    if (map.getLayer(DOOR)) map.removeLayer(DOOR);
    if (map.getSource(SOURCE)) map.removeSource(SOURCE);
  } catch {
    // The map may already be gone.
  }
}
