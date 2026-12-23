// @vitest-environment jsdom
import { Map as MapLibreMap, type LayerSpecification, type SourceSpecification } from "maplibre-gl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { addSceneLayer } from "@/components/map/canvas/addSceneLayer";

// The real MapLibre map, style and layer check. Only the drawing, the worker and
// the resize watcher are absent here, and no layer check uses them.
const tiles: SourceSpecification = { type: "vector", tiles: ["https://tiles.invalid/{z}/{x}/{y}.pbf"] };
const good: LayerSpecification = { id: "good", type: "circle", source: "pubs", "source-layer": "pubs" };
const bad = { ...good, id: "bad", paint: { "circle-radius": "wide" } } as unknown as LayerSpecification;
type FullStyle = NonNullable<MapLibreMap["style"]>;
type CheckedStyle = { _validate: (...args: unknown[]) => boolean };

let map: MapLibreMap;
let reports: Array<{ message: string; sources: string[] }>;

beforeEach(async () => {
  class Idle { observe() {} unobserve() {} disconnect() {} postMessage() {} addEventListener() {} removeEventListener() {} terminate() {} }
  vi.stubGlobal("Worker", Idle);
  vi.stubGlobal("ResizeObserver", Idle);
  vi.stubGlobal("ImageData", class {});
  vi.spyOn(MapLibreMap.prototype, "triggerRepaint").mockImplementation(() => {});
  vi.spyOn(MapLibreMap.prototype as unknown as { _setupPainter: () => void }, "_setupPainter")
    .mockImplementation(function (this: { painter?: unknown }) {
      this.painter = new Proxy({ context: { gl: { isContextLost: () => true } } } as Record<string, unknown>, {
        get: (own, name: string) => own[name] ?? (() => {}),
      });
    });
  map = new MapLibreMap({
    container: document.createElement("div"),
    style: { version: 8, sources: { pubs: tiles, streets: tiles }, layers: [] },
  });
  // Outlives the restored mock, so a late frame cannot draw with the stub painter.
  map.triggerRepaint = () => map;
  await map.once("style.load");
  reports = [];
  map.on("error", ({ error }) => {
    reports.push({ message: error.message, sources: Object.keys(map.getStyle().sources) });
  });
});

afterEach(() => {
  expect(Object.hasOwn(map.style, "serialize")).toBe(false);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("adds a layer without a copy of the full style", () => {
  const fullCopy = vi.spyOn(Object.getPrototypeOf(map.style) as FullStyle, "serialize");
  addSceneLayer(map, good);
  expect(map.getLayer("good")).toBeDefined();
  expect(fullCopy).not.toHaveBeenCalled();
  expect(reports).toEqual([]);
});

it("reports a refused layer once, as MapLibre does, and listeners see the full style", () => {
  map.addLayer(bad);
  const plain = reports.splice(0);
  addSceneLayer(map, bad);
  expect(map.getLayer("bad")).toBeUndefined();
  expect(plain).toEqual([{ message: expect.stringContaining("circle-radius"), sources: ["pubs", "streets"] }]);
  expect(reports).toEqual(plain);
});

it("adds the layer with the full check when the short check throws", () => {
  const seen: number[] = [];
  const style = map.style as unknown as CheckedStyle;
  const check = style._validate;
  const throwing = vi.spyOn(style, "_validate").mockImplementation(function (this: FullStyle, ...args) {
    const sources = Object.keys(this.serialize()?.sources ?? {}).length;
    seen.push(sources);
    if (sources < 2) throw new Error("the check read more of the style");
    return check.apply(this as unknown as CheckedStyle, args);
  });
  addSceneLayer(map, good);
  expect(seen).toEqual([1, 2]);
  expect(map.getLayer("good")).toBeDefined();
  expect(reports).toEqual([]);

  throwing.mockImplementation(() => { throw new Error("the full check fails too"); });
  expect(() => addSceneLayer(map, { ...good, id: "other" })).toThrow("the full check fails too");
});
