import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as maplibregl from "maplibre-gl";

import { rememberInitialPubs, writeSourceData } from "@/components/map/canvas/sourceData";

// MapLibre (maplibre-gl-js#8928) can leave a pubs tile indexed against one data
// version while it holds the features of another, when a write overlaps a tile
// reload. A run of settled writes is therefore followed by one rewrite of the
// newest data once the writes go quiet and the tiles have loaded.
function fakeMap() {
  const writes: GeoJSON.FeatureCollection[] = [];
  const listeners = new Map<string, Set<() => void>>();
  let tilesLoaded = true;
  let zoom = 13;
  const setClusterOptions = vi.fn(async ({ clusterMaxZoom }: { clusterMaxZoom: number }) => {
    zoom = clusterMaxZoom;
  });
  const source = {
    setClusterOptions,
    getClusterOptions: () => ({ clusterMaxZoom: zoom }),
    id: "pubs",
    setData: (data: GeoJSON.FeatureCollection) => {
      writes.push(data);
      tilesLoaded = false;
      return Promise.resolve();
    },
  };
  const map: { style?: unknown } & Record<string, unknown> = {
    style: { tileManagers: { pubs: {} } },
    getSource: (id: string) => {
      if (!map.style) throw new TypeError("Cannot read properties of undefined (reading 'getSource')");
      return id === "pubs" ? source : undefined;
    },
    isSourceLoaded: () => tilesLoaded,
    on: (type: string, fn: () => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    off: (type: string, fn: () => void) => listeners.get(type)?.delete(fn),
  };
  const fire = async (type: string) => {
    for (const fn of [...(listeners.get(type) ?? [])]) fn();
    await vi.advanceTimersByTimeAsync(0);
  };
  const finishTiles = async () => {
    tilesLoaded = true;
    await fire("sourcedata");
  };
  const remove = async () => {
    delete map.style;
    await fire("remove");
  };
  return { map: map as unknown as maplibregl.Map, writes, finishTiles, remove, setClusterOptions };
}

function collection(...ids: string[]): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: ids.map((id) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [0, 0] },
      properties: { id },
    })),
  };
}

describe("writeSourceData settled", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("keeps the initial index until the features change, then repairs the new tiles", async () => {
    const { map, writes, finishTiles } = fakeMap();
    rememberInitialPubs(map, collection("a"));
    writeSourceData(map, "pubs", collection("a"), { settled: true });
    await vi.advanceTimersByTimeAsync(250);
    expect(writes).toHaveLength(0);

    const next = collection("b");
    writeSourceData(map, "pubs", next, { settled: true });
    await finishTiles();
    await vi.advanceTimersByTimeAsync(250);
    expect(writes).toEqual([next, next]);
    writeSourceData(map, "pubs", next, { force: true });
    expect(writes).toEqual([next, next, next]);
  });
});
