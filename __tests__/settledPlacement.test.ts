// @vitest-environment jsdom
import { Map as MapLibreMap } from "maplibre-gl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { keepSettledPlacement } from "@/components/map/canvas/settledPlacement";

// The real MapLibre map, style and camera. Only the drawing, the worker and the
// resize watcher are absent here, and no placement check uses them.
type Style = MapLibreMap["style"];
const engine = () => Object.getPrototypeOf(map.style) as Style;
let map: MapLibreMap;
let own: Style["_updatePlacement"];

beforeEach(async () => {
  class Idle { observe() {} unobserve() {} disconnect() {} postMessage() {} addEventListener() {} removeEventListener() {} terminate() {} }
  vi.stubGlobal("Worker", Idle);
  vi.stubGlobal("ResizeObserver", Idle);
  vi.stubGlobal("ImageData", class {});
  vi.spyOn(MapLibreMap.prototype, "triggerRepaint").mockImplementation(() => {});
  vi.spyOn(MapLibreMap.prototype as unknown as { _setupPainter: () => void }, "_setupPainter")
    .mockImplementation(function (this: { painter?: unknown }) {
      this.painter = new Proxy({ context: { gl: { isContextLost: () => true, getExtension: () => null } } } as Record<string, unknown>, {
        get: (target, name: string) => target[name] ?? (() => {}),
      });
    });
  map = new MapLibreMap({
    container: document.createElement("div"), fadeDuration: 0, center: [0, 51], zoom: 12,
    style: {
      version: 8,
      sources: { pubs: { type: "vector", tiles: ["https://tiles.invalid/{z}/{x}/{y}.pbf"] } },
      layers: [{ id: "prices", type: "symbol", source: "pubs", "source-layer": "pubs" }],
    },
  });
  await map.once("style.load");
  own = engine()._updatePlacement;
});

afterEach(() => {
  engine()._updatePlacement = own;
  // A live map draws a real frame once its mocks are gone. The stubs above stay,
  // because the map tells its worker goodbye after this hook.
  map.remove();
  vi.restoreAllMocks();
});

it("places labels again only when the camera, the layers or a symbol tile changed", () => {
  const place = vi.spyOn(engine(), "_updatePlacement");
  keepSettledPlacement(map);
  const frame = () => {
    place.mockClear();
    const { projectedCamera, context } = map._camera;
    map.style._updatePlacement(projectedCamera, context.worldCoordinateHelper, false, 0, true);
    return place.mock.calls.length;
  };
  expect(frame()).toBe(1);
  expect(frame()).toBe(0);

  map.jumpTo({ zoom: 13 });
  expect(frame()).toBe(1);
  expect(frame()).toBe(0);

  map.addLayer({ id: "names", type: "symbol", source: "pubs", "source-layer": "pubs" });
  expect(frame()).toBe(1);
  expect(frame()).toBe(0);

  const index = vi.spyOn(map.style.crossTileSymbolIndex, "addLayer").mockReturnValueOnce(true);
  expect(frame()).toBe(1);
  index.mockRestore();
  expect(frame()).toBe(0);

  map.style.triggerSymbolPlacement();
  expect(frame()).toBe(1);
  expect(frame()).toBe(0);

  // A held tile. Its last replacement has no symbol, so no symbol tile arrives with it.
  const pubs = map.style.tileManagers.pubs!;
  vi.spyOn(pubs.getSource(), "loadTile").mockResolvedValue();
  const id = map.coveringTiles({ tileSize: 512 })[0]!;
  const tile = pubs._addTile(id);
  tile.state = "loaded";
  tile.hasSymbolBuckets = true;
  expect(frame()).toBe(0);
  pubs._cleanUpVectorTiles({});
  expect(tile.holdingForSymbolFade()).toBe(true);
  expect(frame()).toBe(1);

  // The same tile is needed again before MapLibre drops it.
  pubs._cleanUpVectorTiles({ [id.key]: id });
  expect(tile.holdingForSymbolFade()).toBe(false);
  expect(frame()).toBe(1);
  expect(frame()).toBe(0);
});
