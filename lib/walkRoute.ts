import { haversineKm } from "@/lib/haversine";

export type LngLat = [number, number];

export type WalkRouteSource = "ors" | "straight";

export type WalkLeg = {
  /** Index into the ordered stop list of this leg's start. */
  fromIndex: number;
  /** Index into the ordered stop list of this leg's end. */
  toIndex: number;
  /** Ordered path for the leg — >= 2 points, endpoints at (or snapped near) the two stops. */
  coordinates: LngLat[];
  /** "ors" when a router drew the pavement, "straight" for the haversine fallback. */
  source: WalkRouteSource;
};

// The /api/walk-route budget dials live here, not in the route module. Next's
// generated route types allow a route file to export only its HTTP handlers and
// the known segment-config fields, so a plain constant exported beside GET fails
// the type check as soon as those types are generated (`npm run dev`, webpack,
// writes .next/dev/types/app/api/walk-route/route.ts). A shared module is the
// place a caller and a test may both read them from.

// Per-client budget for the ORS fan-out. 20/min comfortably covers the map's
// debounced route redraws on stop edits while capping a single client far below
// the daily ORS quota if the endpoint is hammered directly.
export const WALK_ROUTE_RATE_LIMIT = 20;
export const WALK_ROUTE_RATE_WINDOW_MS = 60_000;

// The browser waits this long for /api/walk-route. The server stops routing
// two seconds earlier, timed from the start of the request, so its fallback
// answer still arrives.
export const WALK_ROUTE_CLIENT_TIMEOUT_MS = 8_000;
export const WALK_ROUTE_SERVER_DEADLINE_MS = WALK_ROUTE_CLIENT_TIMEOUT_MS - 2_000;

// A crawl is 4-7 stops; cap the routable set so a crafted query can't fan out
// into an unbounded burst of ORS calls. A leg past the first WALK_ROUTE_MAX_STOPS
// gets no cache or provider call, so it is measured straight and never drawn.
export const WALK_ROUTE_MAX_STOPS = 12;

// Round coordinates to ~1m (5dp is ~1.1m at the equator) for a stable cache key.
// The same ordered stop pair keys to the same leg across reversed/edited routes,
// so a crawl's N-1 legs share the cache and router calls stay far under quota.
const CACHE_COORD_DP = 5;

function roundCoord(n: number): number {
  const factor = 10 ** CACHE_COORD_DP;
  return Math.round(n * factor) / factor;
}

/** Stable per-ordered-pair cache key from rounded endpoints (direction matters). */
export function legCacheKey(from: LngLat, to: LngLat): string {
  return `${roundCoord(from[0])},${roundCoord(from[1])}>${roundCoord(to[0])},${roundCoord(to[1])}`;
}

/** The two ends of a leg with no street path. It gives a distance and is never drawn. */
export function straightLegCoordinates(from: LngLat, to: LngLat): LngLat[] {
  return [
    [from[0], from[1]],
    [to[0], to[1]],
  ];
}

/** A finite [lng,lat] inside the valid geographic range. */
export function isValidLngLat(value: unknown): value is LngLat {
  return (
    Array.isArray(value) &&
    value.length === 2 &&
    Number.isFinite(value[0]) &&
    (value[0] as number) >= -180 &&
    (value[0] as number) <= 180 &&
    Number.isFinite(value[1]) &&
    (value[1] as number) >= -90 &&
    (value[1] as number) <= 90
  );
}

/** Encode ordered stops for the walk-route query: `lng,lat;lng,lat;...`. */
export function encodeStops(stops: LngLat[]): string {
  return stops.map(([lng, lat]) => `${lng},${lat}`).join(";");
}

// Decode the `stops` query param. Defensive like decodeCrawl: malformed pairs
// and out-of-range coordinates are dropped, never thrown on. A run of fewer than
// two valid stops yields [] (no drawable leg).
export function parseStops(raw: string | null | undefined): LngLat[] {
  if (!raw) return [];
  const stops: LngLat[] = [];
  for (const part of raw.split(";")) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const [lngRaw, latRaw] = trimmed.split(",");
    const candidate: [number, number] = [Number(lngRaw), Number(latRaw)];
    if (isValidLngLat(candidate)) stops.push(candidate);
  }
  return stops;
}

export type StopPair = {
  fromIndex: number;
  toIndex: number;
  from: LngLat;
  to: LngLat;
};

/** Adjacent stop pairs — N stops yield N-1 legs (mirrors buildRouteLegs). */
export function stopPairs(stops: LngLat[]): StopPair[] {
  const pairs: StopPair[] = [];
  for (let i = 0; i < stops.length - 1; i += 1) {
    const from = stops[i];
    const to = stops[i + 1];
    if (from && to) pairs.push({ fromIndex: i, toIndex: i + 1, from, to });
  }
  return pairs;
}

/** Every leg with no street path: a measure of the walk, not a line for the map. */
export function straightLegs(stops: LngLat[]): WalkLeg[] {
  return stopPairs(stops).map((pair) => ({
    fromIndex: pair.fromIndex,
    toIndex: pair.toIndex,
    coordinates: straightLegCoordinates(pair.from, pair.to),
    source: "straight" as const,
  }));
}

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

export function routeSource(legs: WalkLeg[]): WalkRouteSource {
  return legs.length > 0 && legs.every((leg) => leg.source === "ors") ? "ors" : "straight";
}

// Real walked distance in km along a drawn polyline: the sum of the great-circle
// hops between its consecutive points. For a straight two-point leg this equals
// the haversine distance between the stops; for an ORS pavement leg it is the
// TRUE routed length (always >= the straight-line distance), which is exactly
// what lets a leg label read an honest "walking route" instead of "straight-
// line". Fewer than two points measures nothing (0).
export function polylineDistanceKm(coordinates: LngLat[]): number {
  let km = 0;
  for (let i = 1; i < coordinates.length; i += 1) {
    const from = coordinates[i - 1];
    const to = coordinates[i];
    if (from && to) km += haversineKm(from, to);
  }
  return km;
}

/** A leg's measured distance + how it was drawn — the serializable per-leg
 *  distance breakdown GET /api/walk-route returns so a client can relabel each
 *  leg source-aware (see lib/routeLegs withRoutedDistances). */
export type WalkLegDistance = {
  fromIndex: number;
  toIndex: number;
  /** Distance in km along this leg's drawn polyline (routed length or straight). */
  distanceKm: number;
  source: WalkRouteSource;
  /** The point halfway along the drawn polyline, where the map's time bubble sits. */
  midpoint?: LngLat;
  /** The line stops too far from a pub at one end. `distanceKm` counts that gap in a straight line. */
  apart?: true;
};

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

const METRES_PER_DEGREE = 111_320;
/** A kerb-to-kerb hop is smaller than this, so it goes. A street is wider, so the line stays on it. */
const TIDY_METRES = 4;
/** A dead end this short is a door or a crossing, not part of the walk. */
const STUB_METRES = 15;
const CORNER_METRES = 6;
const CORNER_STEPS = 4;

function metresBetween(a: LngLat, b: LngLat): number {
  return Math.hypot(
    (a[0] - b[0]) * METRES_PER_DEGREE * Math.cos((a[1] * Math.PI) / 180),
    (a[1] - b[1]) * METRES_PER_DEGREE,
  );
}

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

function roundCorners(path: readonly LngLat[]): LngLat[] {
  const toward = (from: LngLat, to: LngLat): LngLat => {
    const length = metresBetween(from, to);
    const share = length === 0 ? 0 : Math.min(CORNER_METRES / length, 0.5);
    return [from[0] + (to[0] - from[0]) * share, from[1] + (to[1] - from[1]) * share];
  };
  return path.flatMap((corner, index) => {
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
}

/** A routed path without its kerb hops and stubs. It stays within a few metres of the street. */
export function tidyWalkPath(path: readonly LngLat[]): LngLat[] {
  const tidy = straighten(dropStubs(path));
  return tidy.map(([lng, lat]) => [Math.round(lng * 1e6) / 1e6, Math.round(lat * 1e6) / 1e6]);
}

/** The path as the map draws it: tidy, with its corners rounded. */
export function drawnWalkPath(path: readonly LngLat[]): LngLat[] {
  return roundCorners(tidyWalkPath(path)).map(([lng, lat]) => [Math.round(lng * 1e6) / 1e6, Math.round(lat * 1e6) / 1e6]);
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

/** The last steps from the end of a street path to a pub. The dots, the missing-route words and the minutes all ask this. */
export function doorStep(street: LngLat, pub: LngLat): "there" | "dots" | "apart" {
  const metres = metresBetween(street, pub);
  return metres < DOOR_METRES[0] ? "there" : metres <= DOOR_METRES[1] ? "dots" : "apart";
}

/** The straight distance a street path leaves out where it ends too far from its pub, or 0. */
export function apartKm(street: LngLat | undefined, pub: LngLat | undefined): number {
  return street && pub && doorStep(street, pub) === "apart" ? haversineKm(street, pub) : 0;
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

/** Per-leg distances in leg order. A leg whose line stops too far from its pub counts that gap and says so. */
export function legDistances(legs: WalkLeg[], stops: readonly LngLat[] = []): WalkLegDistance[] {
  const runs = drawnRuns(legs, stops);
  return legs.map((leg) => {
    const doors = runs.find((run) => run.legs.includes(leg))?.doors ?? [];
    const gapKm = doors.filter(({ stop }) => stop === leg.fromIndex || stop === leg.toIndex)
      .reduce((km, { street, pub }) => km + apartKm(street, pub), 0);
    return {
      fromIndex: leg.fromIndex,
      toIndex: leg.toIndex,
      distanceKm: polylineDistanceKm(leg.coordinates) + gapKm,
      source: leg.source,
      midpoint: polylineMidpoint(leg.coordinates),
      ...(gapKm > 0 ? { apart: true as const } : {}),
    };
  });
}

/** True when the drawn line and its dots reach every stop. */
export function reachesEveryStop({ source, legs }: Pick<WalkRouteResponse, "source"> & { legs?: readonly Partial<WalkLegDistance>[] }): boolean {
  return source === "ors" && !legs?.some((leg) => leg.apart);
}

/** One turn of a routed walk: what to do at `coordinates[at]`. */
export type WalkStep = { text: string; at: number };

/** POST /api/walk-route: one walk from where the reader stands. */
export type ViewerWalk = { source: WalkRouteSource; coordinates: LngLat[]; steps: WalkStep[] };

/** Past this a walk is no answer, and no router call is spent on it. */
export const VIEWER_WALK_MAX_KM = 8;

export type WalkRouteResponse = {
  line: GeoJSON.FeatureCollection<GeoJSON.LineString>;
  source: WalkRouteSource;
  legs: WalkLegDistance[];
};

// Local projection is adequate for short London walking segments. It measures
// proximity only. It cannot establish a safe crossing, entrance or visibility.
function distanceToSegmentMetres(point: LngLat, from: LngLat, to: LngLat): number {
  const latitude = point[1] * Math.PI / 180;
  const xScale = 111_320 * Math.cos(latitude);
  const yScale = 111_320;
  const ax = (from[0] - point[0]) * xScale;
  const ay = (from[1] - point[1]) * yScale;
  const bx = (to[0] - point[0]) * xScale;
  const by = (to[1] - point[1]) * yScale;
  const dx = bx - ax;
  const dy = by - ay;
  const square = dx * dx + dy * dy;
  const fraction = square === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / square));
  return Math.hypot(ax + fraction * dx, ay + fraction * dy);
}

/** Metres from a point to the nearest part of a path. Infinity for a path with no segment. */
export function distanceToPathMetres(point: LngLat, path: readonly LngLat[]): number {
  let nearest = Number.POSITIVE_INFINITY;
  for (let index = 1; index < path.length; index += 1) {
    nearest = Math.min(nearest, distanceToSegmentMetres(point, path[index - 1]!, path[index]!));
  }
  return nearest;
}
