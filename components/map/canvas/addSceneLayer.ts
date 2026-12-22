import type * as maplibregl from "maplibre-gl";

/**
 * Add one layer without copying the whole style.
 *
 * MapLibre checks each new layer against `style.serialize()`, a deep copy of
 * every layer on the map, and the copy costs more than the check. The check
 * reads only the source the layer names, so it gets that source alone. An
 * invalid layer is still reported and still refused.
 */
export function addSceneLayer(map: maplibregl.Map, ...args: Parameters<maplibregl.Map["addLayer"]>): void {
  const { style } = map;
  const [layer] = args;
  const id = "source" in layer && typeof layer.source === "string" ? layer.source : null;
  if (!style || !id) {
    map.addLayer(...args);
    return;
  }
  const source = map.getSource(id)?.serialize();
  style.serialize = () => ({ version: 8, sources: source ? { [id]: source } : {}, layers: [] });
  try {
    map.addLayer(...args);
  } finally {
    // The instance override goes, and the class method answers again.
    Reflect.deleteProperty(style, "serialize");
  }
}
