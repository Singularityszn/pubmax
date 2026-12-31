import type * as maplibregl from "maplibre-gl";
import { ambientMotionLevel, selectedGlowPaint } from "./filters";

const GLOW = "pubs-selected-glow";

type MotionInputs = {
  selectedId: () => string;
  reduced: () => boolean;
  entering: () => boolean;
  entranceFrame: (now: number) => boolean;
};

export function createMapMotion(map: maplibregl.Map, inputs: MotionInputs) {
  let pending: number | null = null;
  let previous: number | null = null;
  let wokeAt = performance.now();
  let blurred = false;
  let waitingForStyle = false;
  let dirty = true;
  let ringVisible = false;
  let ringAt = 0;
  let ringLevel = 0;

  function schedule() {
    if (pending === null && !document.hidden) pending = requestAnimationFrame(frame);
  }

  function invalidate() {
    dirty = true;
    if (inputs.entering() || inputs.selectedId() || ringVisible) schedule();
  }

  function wake() {
    wokeAt = performance.now();
    invalidate();
  }

  function updateVisibility(now: number) {
    dirty = false;
    const id = inputs.selectedId();
    const ring = Boolean(id && map.getLayer(GLOW)) &&
      map.queryRenderedFeatures({ layers: [GLOW] }).some((f) => f.properties.id === id);
    if (ring && !ringVisible) ringAt = now;
    ringVisible = ring;
  }

  function pulse(now: number, dt: number, held: boolean) {
    if (!ringVisible) return false;
    const next = held ? 0 : ambientMotionLevel(ringLevel, dt, now, Math.max(ringAt, wokeAt));
    if (next === 0 && ringLevel === 0) return false;
    ringLevel = next;
    const paint = selectedGlowPaint(now, next);
    map.setPaintProperty(GLOW, "circle-stroke-opacity", paint.opacity);
    map.setPaintProperty(GLOW, "circle-stroke-width", paint.width);
    return next > 0;
  }

  function frame(now: number) {
    pending = null;
    const dt = previous === null ? 1000 / 60 : now - previous;
    previous = null;
    // The entrance only needs the layer structure. Waiting for tiles here
    // would leave the pins at zero opacity on a slow connection.
    const entering = inputs.entranceFrame(now);
    waitingForStyle = !map.isStyleLoaded();
    if (waitingForStyle || !map.getLayer("pubs-point")) {
      if (entering) schedule();
      return;
    }
    if (dirty) updateVisibility(now);
    const held = inputs.reduced() || blurred || document.hidden;
    const pulsing = pulse(now, dt, held);
    if (entering || pulsing) {
      previous = now;
      schedule();
    }
  }

  const onSource = (event: maplibregl.MapSourceDataEvent) => {
    if (event.sourceId === "pubs") invalidate();
  };
  const onRender = () => {
    if (waitingForStyle && map.isStyleLoaded()) invalidate();
  };
  const onBlur = () => { blurred = true; invalidate(); };
  const onFocus = () => { blurred = false; wake(); };
  const cancel = () => {
    if (pending !== null) cancelAnimationFrame(pending);
    pending = null;
    previous = null;
  };
  const onVisibility = () => document.hidden ? cancel() : wake();

  map.on("sourcedata", onSource);
  map.on("style.load", wake);
  map.on("render", onRender);
  map.on("move", invalidate);
  map.on("resize", invalidate);
  window.addEventListener("blur", onBlur);
  window.addEventListener("focus", onFocus);
  document.addEventListener("visibilitychange", onVisibility);
  invalidate();

  return {
    wake,
    invalidate,
    destroy() {
      cancel();
      map.off("sourcedata", onSource);
      map.off("style.load", wake);
      map.off("render", onRender);
      map.off("move", invalidate);
      map.off("resize", invalidate);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    },
  };
}
