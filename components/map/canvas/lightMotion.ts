import type * as maplibregl from "maplibre-gl";

/** Drawing time read before each verdict. The slowest phone draws four frames in it. */
const VERDICT_MS = 700;
const VERDICT_FRAMES = 4;
/** Slower than this, under 20 frames a second, the map trails the finger. */
const SLOW_FRAME_MS = 50;
/** One screen refresh: a light frame this quick leaves room for a full one. */
const QUICK_FRAME_MS = 18;
/** How long the camera rests before the full picture returns. */
const REST_MS = 160;

/** Side streets, paths and streams, as both OpenFreeMap styles name them. */
const SMALL_LINES = ["highway_minor", "highway_path", "waterway"] as const;
/** From this zoom the side streets are the map under the finger, so they stay. */
const STREET_ZOOM = 13;

const farHidden = (opacity: number): maplibregl.ExpressionSpecification =>
  ["step", ["zoom"], 0, STREET_ZOOM, opacity];

/**
 * Lighter frames while the map moves, on a phone whose own frames are slow.
 *
 * The phone shows this by the time each frame takes under the reader's finger.
 * After that a moving map draws one pixel for each CSS pixel and, seen from far
 * out, leaves out its side streets. When it rests, the full picture returns. Pubs, prices, main
 * roads and place names draw throughout. If light frames are quick, full ones
 * get one more chance.
 */
export function lightenSlowMotion(map: maplibregl.Map): void {
  const held = new Map<string, number | undefined>();
  let frames: number[] = [];
  let slow = false;
  let retried = false;
  // The pixel ratio to give back, while the frames are light.
  let full: number | null = null;
  let reading = 0;
  let returning = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  // `setPixelRatio` stops the gesture under the reader's finger. This resizes
  // the canvas and nothing else, so the next frame must follow in the same task.
  const drawAt = (ratio: number) => {
    map._overridePixelRatio = ratio;
    // A lost graphics context has no style, and MapLibre resizes when it returns.
    if (map.style) map._resizeInternal(false);
  };
  const lighten = () => {
    full = map.getPixelRatio();
    frames = [];
    for (const id of SMALL_LINES) {
      if (!map.getLayer(id)) continue;
      const opacity = map.getPaintProperty(id, "line-opacity");
      if (opacity !== undefined && typeof opacity !== "number") continue;
      held.set(id, opacity);
      map.setPaintProperty(id, "line-opacity-transition", { duration: 0, delay: 0 });
      map.setPaintProperty(id, "line-opacity", farHidden(opacity ?? 1));
    }
    if (full > 1) drawAt(1);
  };
  const restore = () => {
    // A lost graphics context takes the style with it. The rebuilt one calls `rest` again.
    if (full === null || map.isMoving() || !map.style?._loaded) return;
    const ratio = full;
    full = null;
    frames = [];
    for (const [id, opacity] of held) {
      // A new theme brings its own street paint. A restored graphics context brings this one back.
      const now = map.getLayer(id) && map.getPaintProperty(id, "line-opacity");
      if (JSON.stringify(now) === JSON.stringify(farHidden(opacity ?? 1))) map.setPaintProperty(id, "line-opacity", opacity);
    }
    held.clear();
    // A screen that changed meanwhile has already set its own ratio.
    if (ratio > 1 && map.getPixelRatio() === 1) {
      drawAt(ratio);
      map.redraw();
    }
  };
  const judge = () => {
    const total = frames.reduce((sum, ms) => sum + ms, 0);
    if (total < VERDICT_MS || frames.length < VERDICT_FRAMES) return;
    // A mean, because a busy graphics chip takes two frames at once and then makes
    // the page wait. The slowest frame can be a tile that landed, so it is left out.
    const mean = (total - Math.max(...frames)) / (frames.length - 1);
    frames = [];
    if (full === null) {
      if (mean > SLOW_FRAME_MS) slow = true;
    } else if (mean < QUICK_FRAME_MS && !retried) {
      slow = false;
      retried = true;
    }
  };
  // The time to the next frame the browser can start. A finger that pauses
  // draws nothing, so a pause is never read as a slow frame.
  const onRender = () => {
    if (!map.isMoving() || reading) return;
    const drawnAt = performance.now();
    reading = requestAnimationFrame(() => {
      reading = 0;
      if (!map.isMoving()) return;
      frames.push(performance.now() - drawnAt);
      judge();
    });
  };

  // The opening flight belongs to the page. Only frames after the reader's first touch are read.
  const start = () => {
    stage.removeEventListener("pointerdown", start);
    stage.removeEventListener("wheel", start);
    map.on("render", onRender);
  };
  const stage = map.getCanvasContainer();
  stage.addEventListener("pointerdown", start);
  stage.addEventListener("wheel", start, { passive: true });
  map.on("move", () => {
    if (slow && full === null && map.isMoving()) lighten();
  });
  const stopResting = () => {
    clearTimeout(timer);
    cancelAnimationFrame(returning);
  };
  const rest = () => {
    stopResting();
    if (full === null) return;
    timer = setTimeout(() => {
      returning = requestAnimationFrame(restore);
    }, REST_MS);
  };
  map.on("moveend", rest);
  map.on("style.load", rest);
  map.once("remove", () => {
    stopResting();
    cancelAnimationFrame(reading);
  });
}
