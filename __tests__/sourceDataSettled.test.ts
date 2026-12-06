import { describe, expect, it } from "vitest";
import type * as maplibregl from "maplibre-gl";

import { writeSourceData } from "@/components/map/canvas/sourceData";

// The pubs source rewrites its data once its tiles finish loading, because
// MapLibre (maplibre-gl-js#8928) can leave a tile indexed against one data
// version while it holds the features of another.
function fakeMap() {
  const writes: GeoJSON.FeatureCollection[] = [];
  const listeners = new Map<string, Set<() => void>>();
  let tilesLoaded = false;
  const source = {
    id: "pubs",
    setData: (data: GeoJSON.FeatureCollection) => {
      writes.push(data);
      tilesLoaded = false;
      return Promise.resolve();
    },
  };
  const map = {
    style: { tileManagers: { pubs: {} } },
    getSource: (id: string) => (id === "pubs" ? source : undefined),
    isSourceLoaded: () => tilesLoaded,
    on: (type: string, fn: () => void) => {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type)!.add(fn);
    },
    off: (type: string, fn: () => void) => listeners.get(type)?.delete(fn),
  };
  const finishTiles = async () => {
    await Promise.resolve();
    tilesLoaded = true;
    for (const fn of [...(listeners.get("sourcedata") ?? [])]) fn();
    await Promise.resolve();
    await Promise.resolve();
  };
  return { map: map as unknown as maplibregl.Map, writes, finishTiles };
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
  it("writes the data again once the source's tiles have loaded", async () => {
    const { map, writes, finishTiles } = fakeMap();
    const data = collection("a", "b");
    writeSourceData(map, "pubs", data, { settled: true });
    expect(writes).toEqual([data]);
    await finishTiles();
    expect(writes).toEqual([data, data]);
    await finishTiles();
    expect(writes).toHaveLength(2);
  });

  it("sends a newer write at once and heals only with the newest data", async () => {
    const { map, writes, finishTiles } = fakeMap();
    const first = collection("a");
    const second = collection("a", "b");
    writeSourceData(map, "pubs", first, { settled: true });
    writeSourceData(map, "pubs", second, { settled: true });
    expect(writes).toEqual([first, second]);
    await finishTiles();
    expect(writes).toEqual([first, second, second]);
  });
});
