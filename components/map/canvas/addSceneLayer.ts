import type * as maplibregl from "maplibre-gl";

/**
 * Add one layer, unless it is already there, without copying the whole style.
 *
 * MapLibre checks each new layer against `style.serialize()`, a deep copy of
 * every layer on the map, and the copy costs more than the check. The check
 * reads only the source the layer names, so its one read gets that source
 * alone. The read itself puts the full method back, before MapLibre can report
 * an error, so no listener sees the short style.
 */
export function addSceneLayer(map: maplibregl.Map, ...args: Parameters<maplibregl.Map["addLayer"]>): void {
  const [layer] = args;
  if (map.getLayer(layer.id)) return;
  const { style } = map;
  const id = "source" in layer && typeof layer.source === "string" ? layer.source : null;
  const source = id ? map.getSource(id)?.serialize() : null;
  if (style && id && source) {
    const restore = () => Reflect.deleteProperty(style, "serialize");
    style.serialize = () => {
      restore();
      return { version: 8, sources: { [id]: source }, layers: [] };
    };
    try {
      map.addLayer(...args);
      return;
    } catch (error) {
      // Past the check, the failure is not about the short style.
      if (map.getLayer(layer.id)) throw error;
    } finally {
      restore();
    }
  }
  map.addLayer(...args);
}
