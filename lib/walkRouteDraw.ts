import { haversineKm } from "@/lib/haversine";
import { metresBetween, roundWalkCorners } from "@/lib/walkCorners";
import { distanceToSegmentMetres, polylineDistanceKm, type LngLat, type WalkLeg, type WalkLegDistance } from "@/lib/walkRoute";

// How a routed walk becomes the line on a map. Only the server and the live
// walk load this. The first view of a map draws lines that are ready made, so
// importing it there puts its weight on every map page.

// Join per-leg coordinate runs into one continuous path, dropping the duplicated
// shared vertex where a leg's end meets the next leg's start (otherwise the
// route carries a doubled point at every stop).
function stitchLegCoordinates(legs: LngLat[][]): LngLat[] {
  const out: LngLat[] = [];
  for (const leg of legs) {
    for (const coord of leg) {
      const last = out[out.length - 1];
      if (last && last[0] === coord[0] && last[1] === coord[1]) continue;
      out.push(coord);
    }
  }
  return out;
}

/** The point halfway along a polyline by distance, so it lies on the drawn path. */
function polylineMidpoint(coordinates: LngLat[]): LngLat {
  const first = coordinates[0] ?? [0, 0];
  let left = polylineDistanceKm(coordinates) / 2;
  for (let i = 1; i < coordinates.length; i += 1) {
    const from = coordinates[i - 1]!;
    const to = coordinates[i]!;
    const km = haversineKm(from, to);
    if (km >= left && km > 0) {
      const t = left / km;
      return [from[0] + (to[0] - from[0]) * t, from[1] + (to[1] - from[1]) * t];
    }
    left -= km;
  }
  return first;
}

/** A kerb-to-kerb hop is smaller than this, so it goes. A street is wider, so the line stays on it. */
const TIDY_METRES = 4;
/** A dead end this short is a door or a crossing, not part of the walk. */
const STUB_METRES = 15;

function dropStubs(path: readonly LngLat[]): LngLat[] {
  const out: LngLat[] = [];
  for (const point of path) {
    if (out.length > 0 && metresBetween(out.at(-1)!, point) < 0.5) continue;
    out.push(point);
    for (let before = out.at(-3); before; before = out.at(-3)) {
      const tip = out.at(-2)!;
      if (metresBetween(tip, before) > STUB_METRES || distanceToSegmentMetres(point, before, tip) > 1) break;
      out.splice(-2, 1);
      if (metresBetween(before, point) < 0.5) out.pop();
    }
  }
  return out;
}

function straighten(path: readonly LngLat[]): LngLat[] {
  if (path.length < 3) return [...path];
  const first = path[0]!;
  const last = path.at(-1)!;
  let furthest = 0;
  let at = 0;
  for (let index = 1; index < path.length - 1; index += 1) {
    const metres = distanceToSegmentMetres(path[index]!, first, last);
    if (metres > furthest) [furthest, at] = [metres, index];
  }
  if (furthest <= TIDY_METRES) return [first, last];
  return [...straighten(path.slice(0, at + 1)).slice(0, -1), ...straighten(path.slice(at))];
}

/** A routed path without its kerb hops and stubs. It stays within a few metres of the street. */
export function tidyWalkPath(path: readonly LngLat[]): LngLat[] {
  const tidy = straighten(dropStubs(path));
  return tidy.map(([lng, lat]) => [Math.round(lng * 1e6) / 1e6, Math.round(lat * 1e6) / 1e6]);
}

/** The path as the map draws it: tidy, with its corners rounded. */
export function drawnWalkPath(path: readonly LngLat[]): LngLat[] {
  return roundWalkCorners(tidyWalkPath(path));
}

/** Two legs that end further apart than this at a stop are on different streets. */
const JOIN_METRES = 5;
/** Dots are straight and nobody has checked what they cross, so they stay short. No published stop is over 30 m from its street. */
const DOOR_METRES = [5, 30] as const;

function nearestOnPath(point: LngLat, path: readonly LngLat[]): LngLat {
  let nearest = path[0]!;
  for (let index = 1; index < path.length; index += 1) {
    const [a, b] = [path[index - 1]!, path[index]!];
    const metres = metresBetween(a, b);
    if (metres === 0) continue;
    const scale = Math.cos((a[1] * Math.PI) / 180) ** 2;
    const along = ((point[0] - a[0]) * (b[0] - a[0]) * scale + (point[1] - a[1]) * (b[1] - a[1]))
      / ((b[0] - a[0]) ** 2 * scale + (b[1] - a[1]) ** 2);
    const t = Math.min(1, Math.max(0, along));
    const at: LngLat = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    if (metresBetween(point, at) < metresBetween(point, nearest)) nearest = at;
  }
  return nearest;
}

/** Where the drawn line of a street path ends. */
export function drawnEnd(path: readonly LngLat[]): LngLat | undefined {
  const end = path.at(-1);
  return end && nearestOnPath(end, drawnWalkPath(path));
}

/** The last steps from the end of a street path to a pub. The dots, the missing-route words and the live walk's arrival all ask this. */
export function doorStep(street: LngLat, pub: LngLat): "there" | "dots" | "apart" {
  const metres = metresBetween(street, pub);
  return metres < DOOR_METRES[0] ? "there" : metres <= DOOR_METRES[1] ? "dots" : "apart";
}

/** The straight steps between each end of a street path and its pub. With them a walk is never shorter than the straight line. */
export function doorStepsKm(path: readonly LngLat[], from: LngLat | undefined, to: LngLat | undefined): number {
  const [start, end] = [path[0], path.at(-1)];
  return (start && from ? haversineKm(from, start) : 0) + (end && to ? haversineKm(end, to) : 0);
}

export function doorFeature(street: LngLat, pub: LngLat): GeoJSON.Feature<GeoJSON.LineString> {
  return { type: "Feature", properties: { source: "ors", door: true }, geometry: { type: "LineString", coordinates: [street, pub] } };
}

type Door = { stop: number; street: LngLat; pub: LngLat };

/** The street paths as they are drawn, and where each one ends beside a pub. */
function drawnRuns(legs: readonly WalkLeg[], stops: readonly LngLat[]): { path: LngLat[]; legs: WalkLeg[]; doors: Door[] }[] {
  const runs: WalkLeg[][] = [];
  for (const leg of legs) {
    if (leg.source !== "ors" || leg.coordinates.length < 2) continue;
    const before = runs.at(-1)?.at(-1);
    if (before?.toIndex === leg.fromIndex && metresBetween(before.coordinates.at(-1)!, leg.coordinates[0]!) <= JOIN_METRES) runs.at(-1)!.push(leg);
    else runs.push([leg]);
  }
  return runs.map((run) => {
    const path = drawnWalkPath(stitchLegCoordinates(run.map((leg) => leg.coordinates)));
    const ends: [number, LngLat][] = [[run[0]!.fromIndex, run[0]!.coordinates[0]!], ...run.map((leg): [number, LngLat] => [leg.toIndex, leg.coordinates.at(-1)!])];
    // Tidying can take the end of a dead-end alley off the line, so a door is measured from the line itself.
    const doors = ends.flatMap(([stop, end]) => stops[stop] ? [{ stop, street: nearestOnPath(end, path), pub: stops[stop] }] : []);
    return { path, legs: run, doors };
  });
}

/**
 * The line the map draws: street paths only. A leg with no street path is left
 * out, because a straight line would run through buildings. Neighbouring
 * street legs are one feature, so the line has no seam at a stop. Where the
 * street stops short of a pub, a `door` feature joins the two, drawn as dots.
 */
export function legsToLineString(legs: WalkLeg[], stops: readonly LngLat[] = []): GeoJSON.FeatureCollection<GeoJSON.LineString> {
  const runs = drawnRuns(legs, stops);
  return {
    type: "FeatureCollection",
    features: [
      ...runs.filter(({ path }) => path.length >= 2).map(({ path }) => ({ type: "Feature" as const, properties: { source: "ors" }, geometry: { type: "LineString" as const, coordinates: path } })),
      ...runs.flatMap(({ doors }) => doors.filter(({ street, pub }) => doorStep(street, pub) === "dots").map(({ street, pub }) => doorFeature(street, pub))),
    ],
  };
}

/** Per-leg distances in leg order, from pub to pub. A leg whose line stops too far from its pub says so. */
export function legDistances(legs: WalkLeg[], stops: readonly LngLat[] = []): WalkLegDistance[] {
  const runs = drawnRuns(legs, stops);
  return legs.map((leg) => {
    const doors = runs.find((run) => run.legs.includes(leg))?.doors ?? [];
    const apart = doors.some(({ stop, street, pub }) => (stop === leg.fromIndex || stop === leg.toIndex) && doorStep(street, pub) === "apart");
    return {
      fromIndex: leg.fromIndex,
      toIndex: leg.toIndex,
      distanceKm: polylineDistanceKm(leg.coordinates) + doorStepsKm(leg.coordinates, stops[leg.fromIndex], stops[leg.toIndex]),
      source: leg.source,
      midpoint: polylineMidpoint(leg.coordinates),
      ...(apart ? { apart: true as const } : {}),
    };
  });
}
