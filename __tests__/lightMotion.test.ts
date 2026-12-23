import type * as maplibregl from "maplibre-gl";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { lightenSlowMotion } from "@/components/map/canvas/lightMotion";

let clock = 0;
const frames: Array<() => void> = [];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => frames.push(run));
  vi.stubGlobal("cancelAnimationFrame", vi.fn());
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const nextFrame = (ms: number) => {
  clock += ms;
  for (const run of frames.splice(0)) run();
};

function phoneMap() {
  const listeners: Record<string, Array<() => void>> = {};
  const on = (type: string, run: () => void) => (listeners[type] ??= []).push(run);
  const say = (type: string) => listeners[type]?.forEach((run) => run());
  const stage = new EventTarget();
  const paint: Record<string, unknown> = {
    highway_minor: 0.9, highway_path: 0.9, waterway: undefined,
    highway_major_inner: 1, "tube-lines-color": 0.95, "pubs-price-pill": 1,
  };
  let moving = false;
  const map = {
    style: { _loaded: true } as { _loaded: boolean } | null,
    _overridePixelRatio: 2,
    _resizeInternal: vi.fn(),
    redraw: vi.fn(),
    getCanvasContainer: () => stage,
    getPixelRatio: () => map._overridePixelRatio,
    isMoving: () => moving,
    getLayer: (id: string) => Boolean(map.style?._loaded) && id in paint,
    getPaintProperty: (id: string) => paint[id],
    setPaintProperty: (id: string, name: string, value: unknown) => {
      if (name === "line-opacity") paint[id] = value;
    },
    on,
    once: on,
  };
  lightenSlowMotion(map as unknown as maplibregl.Map);
  const look = () => ({ ratio: map.getPixelRatio(), ...paint });
  const drag = (count: number, frameMs: number, lift = () => {}) => {
    stage.dispatchEvent(new Event("pointerdown"));
    moving = true;
    for (let i = 0; i < count; i++) {
      say("move");
      say("render");
      nextFrame(frameMs);
    }
    const seen = look();
    lift();
    moving = false;
    say("moveend");
    vi.advanceTimersByTime(1_000);
    nextFrame(16);
    return seen;
  };
  // MapLibre drops the style with the context, then rebuilds it from a copy that has the same paint.
  const loseContext = () => { map.style = null; };
  const restoreContext = () => {
    map.style = { _loaded: false };
    say("webglcontextrestored");
    vi.advanceTimersByTime(1_000);
    nextFrame(16);
    map.style = { _loaded: true };
    say("style.load");
    vi.advanceTimersByTime(1_000);
    nextFrame(16);
  };
  return { look, drag, loseContext, restoreContext };
}

it("draws a slow phone's moving map lighter, keeps every pub and main road, and gives the full map back at rest", () => {
  const { look, drag } = phoneMap();
  const full = look();

  const farOnly = (opacity: number) => ["step", ["zoom"], 0, 13, opacity];
  expect(drag(12, 200)).toEqual({
    ...full, ratio: 1, highway_minor: farOnly(0.9), highway_path: farOnly(0.9), waterway: farOnly(1),
  });
  expect(look()).toEqual(full);
});

it("leaves a phone alone when its frames are quick, or slow only once", () => {
  const { look, drag } = phoneMap();
  const full = look();

  expect(drag(90, 16)).toEqual(full);
  drag(1, 900);
  expect(drag(90, 16)).toEqual(full);
});

it("gives the full map back when the finger lifts while the graphics context is lost", () => {
  const { look, drag, loseContext, restoreContext } = phoneMap();
  const full = look();

  drag(12, 200, loseContext);
  restoreContext();
  expect(look()).toEqual(full);
});
