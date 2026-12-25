import type * as maplibregl from "maplibre-gl";
import { ambientMotionLevel, selectedGlowPaint } from "./filters";

const GLOW = "pubs-selected-glow";

export function createSelectionPulse(map: maplibregl.Map) {
  let dirty = true;
  let selection = "";
  let visible = false;
  let appearedAt = 0;
  let level = 0;

  // Query the layer's own selectedPinFilter only when its result can change.
  // Listening to every render would query again after each pulse write.
  const invalidate = () => { dirty = true; };
  const onSource = (event: maplibregl.MapSourceDataEvent) => {
    if (event.sourceId === "pubs") invalidate();
  };
  map.on("sourcedata", onSource);
  map.on("style.load", invalidate);
  map.on("move", invalidate);
  map.on("resize", invalidate);

  return {
    frame(now: number, dt: number, selectedId: string, wokeAt: number | null, held: boolean) {
      if (dirty || selection !== selectedId) {
        dirty = false;
        const drawn = Boolean(selectedId && map.getLayer(GLOW)) &&
          map.queryRenderedFeatures({ layers: [GLOW] }).some((f) => f.properties.id === selectedId);
        // A price or drink change can reveal a pin after the camera has rested.
        if (drawn && !visible) appearedAt = now;
        visible = drawn;
        selection = selectedId;
      }
      if (!visible) return;
      const next = held ? 0 : ambientMotionLevel(level, dt, now, Math.max(appearedAt, wokeAt ?? 0));
      if (next === 0 && level === 0) return;
      level = next;
      const pulse = selectedGlowPaint(now, level);
      map.setPaintProperty(GLOW, "circle-stroke-opacity", pulse.opacity);
      map.setPaintProperty(GLOW, "circle-stroke-width", pulse.width);
    },
    destroy() {
      map.off("sourcedata", onSource);
      map.off("style.load", invalidate);
      map.off("move", invalidate);
      map.off("resize", invalidate);
    },
  };
}
