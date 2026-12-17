import { pubClusterMaxZoom } from "./pinZoom";
import type * as maplibregl from "maplibre-gl";

// Every setData makes the MapLibre worker re-index the source and the map
// re-place its symbols. During the opening stream the same features were sent
// again for each shard that landed, so a source skips a write that changes
// none of its features. A caller never mutates a collection after writing it.
const written = new WeakMap<maplibregl.GeoJSONSource, GeoJSON.FeatureCollection>();

export function rememberInitialPubs(map: maplibregl.Map, data: GeoJSON.FeatureCollection): void {
  const source = map.getSource<maplibregl.GeoJSONSource>("pubs");
  if (source) written.set(source, data);
}

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  return JSON.stringify(a) === JSON.stringify(b);
}

function sameGeometry(a: GeoJSON.Geometry, b: GeoJSON.Geometry): boolean {
  if (a.type === "Point" && b.type === "Point") {
    return a.coordinates.length === b.coordinates.length && a.coordinates.every((value, index) => value === b.coordinates[index]);
  }
  return sameValue(a, b);
}

function sameFeature(a: GeoJSON.Feature, b: GeoJSON.Feature): boolean {
  if (a === b) return true;
  if (a.id !== b.id || !sameGeometry(a.geometry, b.geometry)) return false;
  const left = a.properties ?? {};
  const right = b.properties ?? {};
  const keys = Object.keys(left);
  if (keys.length !== Object.keys(right).length) return false;
  return keys.every((key) => key in right && sameValue(left[key], right[key]));
}

function sameFeatureCollection(a: GeoJSON.FeatureCollection, b: GeoJSON.FeatureCollection): boolean {
  if (a === b) return true;
  if (a.features.length !== b.features.length) return false;
  return a.features.every((feature, index) => sameFeature(feature, b.features[index]!));
}

// MapLibre bug maplibre-gl-js#8928: a setData that overlaps a reload of the
// source's tiles can leave a tile whose query index belongs to one data version
// and whose raw features belong to another. Taps then resolve to the wrong pub,
// and viewport queries throw "feature index out of bounds", until the source is
// written again. A layer relayout (setFilter, setLayoutProperty, a data-driven
// paint change) also reloads the tiles, so the write cannot tell whether it is
// safe. Every settled write is sent at once, so the first priced pin never
// waits. Once no newer settled write has arrived for a quiet window and the
// tiles have loaded, the newest data is written once more, so every tile is
// rebuilt from one version. A burst of writes costs one extra reload.
const SETTLED_QUIET_MS = 250;
const settledGeneration = new WeakMap<maplibregl.GeoJSONSource, number>();

function sourceTilesLoaded(map: maplibregl.Map, sourceId: string): boolean {
  if (!map.style?.tileManagers?.[sourceId]) return true;
  return map.isSourceLoaded(sourceId);
}

function whenSourceTilesLoaded(map: maplibregl.Map, sourceId: string): Promise<void> {
  return new Promise((resolve) => {
    const check = () => {
      if (!sourceTilesLoaded(map, sourceId)) return;
      map.off("sourcedata", check);
      map.off("idle", check);
      map.off("remove", check);
      resolve();
    };
    map.on("sourcedata", check);
    map.on("idle", check);
    map.on("remove", check);
    check();
  });
}

async function writeSettled(map: maplibregl.Map, source: maplibregl.GeoJSONSource, data: GeoJSON.FeatureCollection) {
  const generation = (settledGeneration.get(source) ?? 0) + 1;
  settledGeneration.set(source, generation);
  const isNewest = () => settledGeneration.get(source) === generation;
  await source.setData(data).catch(() => undefined);
  await new Promise((resolve) => setTimeout(resolve, SETTLED_QUIET_MS));
  if (!isNewest()) return;
  await whenSourceTilesLoaded(map, source.id);
  if (!isNewest() || !map.style || map.getSource(source.id) !== source) return;
  await source.setData(data).catch(() => undefined);
}

/** setData on a GeoJSON source, skipped when the source already holds these features. */
export function writeSourceData(
  map: maplibregl.Map,
  sourceId: string,
  data: GeoJSON.FeatureCollection,
  { force = false, settled = false }: { force?: boolean; settled?: boolean } = {},
): void {
  const source = map.getSource(sourceId) as maplibregl.GeoJSONSource | undefined;
  if (!source) return;
  const previous = written.get(source);
  if (sourceId === "pubs") {
    const clusterMaxZoom = pubClusterMaxZoom(data);
    if (source.getClusterOptions().clusterMaxZoom !== clusterMaxZoom) {
      void source.setClusterOptions({ cluster: true, clusterMaxZoom }).catch(() => undefined);
    }
  }
  if (!force && previous && sameFeatureCollection(previous, data)) return;
  written.set(source, data);
  if (!settled) {
    source.setData(data);
    return;
  }
  void writeSettled(map, source, data);
}

/** Preserve the layer stack, but do not send a second empty index to the worker. */
export function writeOverlayData(
  map: maplibregl.Map,
  sourceId: string,
  data: GeoJSON.FeatureCollection,
): void {
  const source = map.getSource<maplibregl.GeoJSONSource>(sourceId);
  if (!source) return;
  if (data.features.length === 0) {
    const current = source.serialize().data;
    if (typeof current !== "string" && current?.type === "FeatureCollection" && current.features.length === 0) return;
  }
  void source.setData(data);
}
