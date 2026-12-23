/**
 * Fewer full draws while a map that the processor draws is still loading.
 *
 * MapLibre redraws the whole canvas for each tile, label and icon that lands,
 * about 70 times on a cold load. A graphics card draws each one in a few
 * milliseconds. Without a card each takes up to half a second of the thread
 * that answers taps, so the page is frozen for most of its load. Only the draw
 * waits here: MapLibre still loads and places on every frame. A frame that was
 * not drawn sends no "render", because the app reads that as "on the screen".
 */
import type * as maplibregl from "maplibre-gl";

import { drawnInSoftware } from "@/components/map/canvas/webgl";

/** The longest a change stays undrawn while the map loads. */
const DRAW_GAP_MS = 2_000;

/** The same while the camera travels, so the street map keeps up with the markers over it. */
const MOVING_DRAW_GAP_MS = 250;

/** The reader's first action on the page ends the wait for good: from then on every frame draws. */
const ACTIONS = ["pointerdown", "wheel", "keydown"] as const;

export function paceSoftwareDraws(map: maplibregl.Map): void {
  const painter = map.painter;
  if (!painter?.render || !drawnInSoftware(map)) return;
  const draw = painter.render;

  let drawnAt = -Infinity;
  let owed = false;
  let due = false;
  let drew = true;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const drawOwed = () => {
    clearTimeout(timer);
    timer = undefined;
    if (!owed) return;
    due = true;
    map.triggerRepaint();
  };
  const paced: typeof draw = (...args) => {
    const wait = drawnAt + (map.isMoving() ? MOVING_DRAW_GAP_MS : DRAW_GAP_MS) - performance.now();
    if (!due && wait > 0) {
      owed = true;
      drew = false;
      timer ??= setTimeout(drawOwed, wait);
      return;
    }
    due = false;
    owed = false;
    drew = true;
    draw.apply(painter, args);
    drawnAt = performance.now();
  };
  const fire = map.fire;
  const fireDrawn = ((...args: Parameters<typeof fire>) => {
    const event: unknown = args[0];
    if (!drew && typeof event === "object" && event && "type" in event && event.type === "render") return map;
    return fire.apply(map, args);
  }) as typeof fire;
  // A resize empties the canvas and a move ends somewhere new, so the next frame always draws.
  const drawNext = () => {
    due = true;
  };
  const release = () => {
    if (painter.render === paced) painter.render = draw;
    if (map.fire === fireDrawn) map.fire = fire;
    drew = true;
    map.off("resize", drawNext);
    map.off("idle", drawOwed);
    map.off("moveend", drawNext);
    map.off("remove", release);
    map.off("webglcontextlost", release);
    for (const type of ACTIONS) window.removeEventListener(type, act, true);
    clearTimeout(timer);
  };
  const act = () => {
    release();
    if (owed) map.triggerRepaint();
  };

  painter.render = paced;
  map.fire = fireDrawn;
  map.on("resize", drawNext);
  map.on("idle", drawOwed);
  map.on("moveend", drawNext);
  map.on("remove", release);
  // A restored context brings a new painter, which nothing here wraps.
  map.on("webglcontextlost", release);
  for (const type of ACTIONS) window.addEventListener(type, act, true);
}
