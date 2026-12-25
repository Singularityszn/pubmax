import { describe, expect, it } from "vitest";

import type { MapOverlay } from "@/lib/mobileShell";
import {
  mapSurfaceOverlay,
  mobileShellIsReady,
  mapSurfaceStateOf,
  transition,
  type MapSurface,
  type MapSurfaceState,
} from "@/lib/mapSurfaceState";

const owners = {
  splitList: false,
  logIntentFallbackVisible: false,
  detailOpen: false,
  planningOpen: false,
  storyOpen: false,
  mapOverlay: "layers" as MapOverlay,
};

const at = (surface: MapSurface, lane: MapSurfaceState["lane"] = "none"): MapSurfaceState => ({ lane, surface });

const SURFACES: MapSurface[] = [
  { kind: "none" },
  { kind: "venue" },
  { kind: "planner" },
  { kind: "landmark" },
  { kind: "overlay", overlay: "layers" },
];

describe("transition", () => {
  it("opens a venue over any surface and closes the planner, its sheet and any overlay", () => {
    for (const surface of SURFACES) {
      expect(transition(at(surface), { type: "open-venue" })).toEqual({
        state: at({ kind: "venue" }),
        retire: ["planner", "planner-sheet", "overlay"],
      });
    }
  });

  it("gives the phone's one sheet to an overlay and closes the venue and the planner", () => {
    for (const surface of SURFACES) {
      expect(transition(at(surface), { type: "overlay", overlay: "tonight", phone: true })).toEqual({
        state: at({ kind: "overlay", overlay: "tonight" }),
        retire: ["venue", "planner"],
      });
    }
  });

  it("never changes the lane", () => {
    const events = [
      { type: "open-venue" },
      { type: "open-planner" },
      { type: "overlay", overlay: "layers", phone: true },
      { type: "overlay", overlay: "none", phone: false },
    ] as const;
    for (const surface of SURFACES) {
      for (const event of events) {
        expect(transition(at(surface, "split"), event).state.lane).toBe("split");
      }
    }
  });
});

it("keeps active phone surfaces reachable while the map is loading", () => {
  const picker = mapSurfaceStateOf({ ...owners, logIntentFallbackVisible: true });
  const search = transition(picker, { type: "overlay", overlay: "search", phone: true }).state;
  const venue = transition(picker, { type: "open-venue" }).state;
  const restoredPicker = mapSurfaceStateOf({ ...owners, mapOverlay: "moment" });
  for (const state of [picker, search, venue, restoredPicker]) {
    expect(mobileShellIsReady(true, mapSurfaceOverlay(state))).toBe(true);
  }
  expect(mobileShellIsReady(true, "none")).toBe(false);
  expect(mobileShellIsReady(true, "none", true)).toBe(true);
  expect(mobileShellIsReady(false, "none")).toBe(true);
});
