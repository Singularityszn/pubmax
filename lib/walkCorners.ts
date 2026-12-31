import type { LngLat } from "@/lib/walkRoute";

const METRES_PER_DEGREE = 111_320;
const CORNER_METRES = 6;
const CORNER_STEPS = 4;

export function metresBetween(a: LngLat, b: LngLat): number {
  return Math.hypot(
    (a[0] - b[0]) * METRES_PER_DEGREE * Math.cos((a[1] * Math.PI) / 180),
    (a[1] - b[1]) * METRES_PER_DEGREE,
  );
}

/** A tidy path (`tidyWalkPath`) with its corners rounded, as the map draws it. */
export function roundWalkCorners(path: readonly LngLat[]): LngLat[] {
  const toward = (from: LngLat, to: LngLat): LngLat => {
    const length = metresBetween(from, to);
    const share = length === 0 ? 0 : Math.min(CORNER_METRES / length, 0.5);
    return [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share];
  };
  const rounded = path.flatMap((corner, index) => {
    const before = path[index - 1];
    const after = path[index + 1];
    if (!before || !after) return [corner];
    const start = toward(corner, before);
    const end = toward(corner, after);
    return Array.from({ length: CORNER_STEPS + 1 }, (_, step): LngLat => {
      const t = step / CORNER_STEPS;
      const [a, b, c] = [(1 - t) ** 2, 2 * t * (1 - t), t ** 2];
      return [a * start[0] + b * corner[0] + c * end[0], a * start[1] + b * corner[1] + c * end[1]];
    });
  });
  return rounded.map(([lng, lat]) => [Math.round(lng * 1e6) / 1e6, Math.round(lat * 1e6) / 1e6]);
}
