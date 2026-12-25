// @vitest-environment jsdom

import { describe, expect, it } from "vitest";
import {
  GESTURE_CAMERA_HOLD_MS,
  cameraIntentBlocked,
  idleGestureCameraState,
  installMapGestureGuard,
} from "@/lib/mapGestureGuard";

const HELD = { active: true, endedAt: null };
const JUST_LET_GO = (now: number) => ({ active: false, endedAt: now });

describe("cameraIntentBlocked — a gesture in hand", () => {
  it("stops every camera writer while fingers are on the glass", () => {
    for (const kind of ["city", "cluster", "nearby", "query", "route", "venue", "landmark", "area"] as const) {
      expect(cameraIntentBlocked(kind, HELD, 1_000)).toBe(true);
    }
  });
});

describe("cameraIntentBlocked — the hold after a gesture", () => {
  it("keeps a reactive fit off the map for the whole hold", () => {
    expect(cameraIntentBlocked("route", JUST_LET_GO(1_000), 1_000)).toBe(true);
    expect(cameraIntentBlocked("query", JUST_LET_GO(1_000), 1_000 + GESTURE_CAMERA_HOLD_MS - 1)).toBe(true);
  });

  // Panning to a pin and then tapping it is the ordinary way into a venue. A
  // two second dead spot there would be a worse defect than the one the hold
  // exists to fix, so a move the reader ASKED for is never held.
  it("never holds a move the reader asked for", () => {
    for (const kind of ["venue", "cluster", "city", "nearby", "landmark", "area"] as const) {
      expect(cameraIntentBlocked(kind, JUST_LET_GO(1_000), 1_001)).toBe(false);
    }
  });
});

describe("map contact ownership", () => {
  it("records reader camera movement without counting a tap or a programmatic move", () => {
    const container = document.createElement("div");
    const state = { current: idleGestureCameraState() };
    const guard = installMapGestureGuard(container, state, () => {});
    container.dispatchEvent(Object.assign(new Event("pointerdown"), { pointerId: 1 }));
    window.dispatchEvent(Object.assign(new Event("pointerup"), { pointerId: 1 }));
    expect(state.current.movementSerial ?? 0).toBe(0);
    guard.begin("zoom")({});
    expect(state.current.movementSerial ?? 0).toBe(0);
    guard.begin("drag")({ originalEvent: new Event("pointermove") });
    guard.end("drag")();
    expect(state.current.movementSerial).toBe(1);
    // A mouse-wheel zoom starts from MapLibre's timer with no originalEvent.
    container.dispatchEvent(new Event("wheel"));
    guard.begin("zoom")({});
    expect(state.current.movementSerial).toBe(2);
    guard.dispose();
  });
});
