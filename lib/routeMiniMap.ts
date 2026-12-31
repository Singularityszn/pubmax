// Pure route geometry shared by the plan-page route card
// (components/plan/PlanRouteMiniMap), the walk-route client and the static SVG
// mini-maps. The plan card itself is a MapLibre preview (lib/planCrawlRouteMap);
// it takes its coordinate types, bounds, stop query and walk-route line parsing
// from here. The projection helpers fit coordinates into a fixed SVG viewBox
// with a simple equirectangular fit + padding for the SVG mini-maps.
//
// Everything here is pure and framework-free so the projection/fit maths is
// unit-testable with no network and no React (mirrors lib/routeLegs.ts).

/** A `[longitude, latitude]` pair — same axis order as GeoJSON positions. */
export type LngLat = [number, number];

/** Geographic extent the projection fits into the viewport. */
export type Bounds = { minLng: number; minLat: number; maxLng: number; maxLat: number };

/** Tight geographic bounds around the coordinates, or null when empty. */
export function boundsFromCoords(coords: readonly LngLat[]): Bounds | null {
  if (coords.length === 0) return null;
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  for (const [lng, lat] of coords) {
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
  }
  if (!Number.isFinite(minLng) || !Number.isFinite(minLat)) return null;
  return { minLng, minLat, maxLng, maxLat };
}

/** `stops=` query value for GET /api/walk-route: `lng,lat;lng,lat;…`. */
export function stopsParam(coords: readonly LngLat[]): string {
  return coords.map(([lng, lat]) => `${lng},${lat}`).join(";");
}

/** The street segments in travel order. The dots to a pub's door are no part of the path, so they are left out. */
export function lineCoordsFromFeatureCollection(value: unknown): LngLat[] {
  if (!value || typeof value !== "object") return [];
  const features = (value as { features?: unknown }).features;
  if (!Array.isArray(features)) return [];
  const coords: LngLat[] = [];
  for (const feature of features) {
    const { geometry, properties } = (feature ?? {}) as { geometry?: unknown; properties?: { door?: unknown } | null };
    if (properties?.door) continue;
    if (!geometry || typeof geometry !== "object") continue;
    const geom = geometry as { type?: unknown; coordinates?: unknown };
    if (geom.type !== "LineString" || !Array.isArray(geom.coordinates)) continue;
    const segment: LngLat[] = [];
    for (const pair of geom.coordinates) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const [lng, lat] = pair;
      if (typeof lng === "number" && typeof lat === "number") segment.push([lng, lat]);
    }
    if (segment.length >= 2) coords.push(...segment);
  }
  return coords;
}
