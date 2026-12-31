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
  /** The line stops too far from a pub at one end, so its dots cannot reach it. */
  apart?: true;
};

/** What the map, the plan and the live walk say, so one fault has one name. */
export const WALK_ROUTE_PART_MISSING = "Part of the walking route is missing";
export const WALK_ROUTE_MISSING = "Walking route unavailable";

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
export function distanceToSegmentMetres(point: LngLat, from: LngLat, to: LngLat): number {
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
