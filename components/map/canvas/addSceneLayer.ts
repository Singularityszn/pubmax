import type * as maplibregl from "maplibre-gl";

/**
 * Add one layer without copying the whole style.
 *
 * MapLibre checks each new layer against `style.serialize()`, a deep copy of
 * every layer on the map, and the copy costs more than the check. The check
 * reads only the source the layer names, so it gets that source alone. A layer
 * refused this way gets the full check, so an engine upgrade that reads more of
 * the style costs time and never a layer.
 */
export function addSceneLayer(map: maplibregl.Map, ...args: Parameters<maplibregl.Map["addLayer"]>): void {
  const { style } = map;
  const [layer] = args;
  const id = "source" in layer && typeof layer.source === "string" ? layer.source : null;
  const source = id ? map.getSource(id)?.serialize() : null;
  if (style && id && source) {
    style.serialize = () => ({ version: 8, sources: { [id]: source }, layers: [] });
    try {
      map.addLayer(...args);
    } finally {
      // The instance override goes, and the class method answers again.
      Reflect.deleteProperty(style, "serialize");
    }
  }
  if (!map.getLayer(layer.id)) map.addLayer(...args);
}
