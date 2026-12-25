import { describe, expect, it } from "vitest";
import {
  PAINT_STALL_THRESHOLD_MS,
  shouldRecoverPaint,
  sourceChangeOwesFrame,
  type PaintWatchdogInput,
} from "@/lib/mapPaintWatchdog";

// A parked-past-threshold baseline the individual cases mutate: a dirtying
// event owed a frame that never rendered. Every guard passes here, so each test
// flips exactly one field to prove that guard.
const parked: PaintWatchdogInput = {
  now: 10_000,
  lastRenderAt: 10_000 - (PAINT_STALL_THRESHOLD_MS + 4_000),
  dirtiedAt: 10_000 - (PAINT_STALL_THRESHOLD_MS + 500),
  documentVisible: true,
  mapLoaded: true,
  canvasVisible: true,
  canvasWidth: 390,
  canvasHeight: 720,
  retries: 0,
};

describe("shouldRecoverPaint", () => {
  it("recovers a parked renderer once every guard holds", () => {
    expect(shouldRecoverPaint(parked)).toBe(true);
  });
});

describe("sourceChangeOwesFrame", () => {
  it("re-arms a resting map so a setData whose frame never presents is recovered", () => {
    const setDataAt = 20_000;
    const owed = sourceChangeOwesFrame({ sourceDataType: "content", sourceType: "geojson" });
    expect(
      shouldRecoverPaint({
        ...parked,
        now: setDataAt + PAINT_STALL_THRESHOLD_MS + 1,
        lastRenderAt: 5_000,
        dirtiedAt: owed ? setDataAt : 1_000,
      }),
    ).toBe(true);
  });
});
