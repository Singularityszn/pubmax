import type * as maplibregl from "maplibre-gl";

type Box = [[number, number], [number, number]];

// The camera box the map opens inside. MapLibre also raises the zoom until the
// view fits the box, so the UK overview's framing depends on its width.
export const UK_BOUNDS: Box = [
  [-8.7, 49.8],
  [1.9, 61],
];

// The box once the map has settled: the UK and the whole Republic of Ireland,
// whose west coast reaches about 10.45° W.
export const UK_AND_IRELAND_BOUNDS: Box = [
  [-10.8, 49.8],
  [1.9, 61],
];

/**
 * The box a map opens inside. An opening inside the UK box keeps it, so every
 * UK opening frames as it always has. An opening west of it, such as a link to
 * a Galway pub, opens inside the wider box. A caller's own box is kept.
 */
export function openingMaxBounds(maxBounds: Box, center: readonly [number, number]): Box {
  return maxBounds === UK_BOUNDS && center[0] < UK_BOUNDS[0][0] ? UK_AND_IRELAND_BOUNDS : maxBounds;
}

/** Maps still inside the box they opened in. */
const openingBoxes = new WeakSet<maplibregl.Map>();

/**
 * Ireland joins the UK box when the opening ends: at the map's first idle, or
 * just before the app first aims the camera elsewhere. MapLibre clamps a move
 * to the box it starts in, so a link to a Galway pub must widen before it flies.
 */
export function widenBoundsAfterOpening(map: maplibregl.Map, maxBounds: Box): void {
  if (maxBounds !== UK_BOUNDS) return;
  openingBoxes.add(map);
  map.once("idle", () => widenOpeningBounds(map));
}

export function widenOpeningBounds(map: maplibregl.Map): void {
  if (openingBoxes.delete(map)) map.setMaxBounds(UK_AND_IRELAND_BOUNDS);
}
