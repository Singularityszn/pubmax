import type { SlimVenue } from "./venuesSlim";

type GridCells = Map<string, SlimVenue[]>;

export type SlimGridRead =
  | { phase: "idle" }
  | { phase: "loading"; pending: Promise<void> }
  | { phase: "ready"; cells: GridCells };

type GridEvent =
  | { type: "start"; pending: Promise<void> }
  | { type: "finish"; cells: GridCells | null };

export function transitionSlimGridRead(state: SlimGridRead, event: GridEvent): SlimGridRead {
  if (event.type === "start") {
    return state.phase === "idle" ? { phase: "loading", pending: event.pending } : state;
  }
  if (state.phase !== "loading") return state;
  return event.cells ? { phase: "ready", cells: event.cells } : { phase: "idle" };
}
