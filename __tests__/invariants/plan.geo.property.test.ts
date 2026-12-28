import * as fc from "fast-check";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { CITIES, listEnabledCities, pointInCityBounds, type CityId } from "@/lib/cities";
import { CITY_BOUNDS, cityForPoint } from "@/lib/cityBounds.mjs";
import { curatedCrawls } from "@/lib/curatedCrawls";
import { curatedWalkReach } from "@/lib/curatedWalkReach";
import { formatDistance } from "@/lib/formatDistance";
import { coarsenViewerPoint } from "@/lib/geo";
import { haversineMeters } from "@/lib/greatCircle.mjs";
import { haversineKm } from "@/lib/haversine";
import { boundsForOpeningView, latFromMercator, mercatorY } from "@/lib/mapOpeningBounds";
import { nearbyVenuesForMap, nearestVenueIds } from "@/lib/nearby";
import { nearestEnabledCity } from "@/lib/nearestCity";
import { nearestStationZone } from "@/lib/nearestStationZone.mjs";
import { inPubMapBounds } from "@/lib/pubMapBounds.mjs";
import { buildRouteLegs, legMinutes, withRoutedDistances } from "@/lib/routeLegs";
import type { Venue } from "@/lib/venues";
import { walkMinutesFromKm } from "@/lib/walkMinutes";
import {
  distanceToPathMetres, encodeStops, isValidLngLat, legCacheKey, parseStops, polylineDistanceKm, stopPairs, type LngLat,
} from "@/lib/walkRoute";
import { estimateStraightLinePlanWalking } from "@/lib/walkRouteLegs";

import { check, hostileText, listPublicData, londonCellVenues, readPublicJson, type PackVenue } from "./invariantRun";

const EARTH_HALF_CIRCUMFERENCE_M = Math.PI * 6_371_000;

const lat = fc.oneof(
  fc.double({ min: -90, max: 90, noNaN: true }),
  fc.constantFrom(-90, 90, 0, -0, 51.5074, 49.8, 61, 89.999999, -89.999999),
);
const lng = fc.oneof(
  fc.double({ min: -180, max: 180, noNaN: true }),
  fc.constantFrom(-180, 180, 0, -0, 179.999999, -179.999999, -0.1278),
);
const point = fc.tuple(lat, lng);
const ukPoint = fc.tuple(fc.double({ min: 49.8, max: 61, noNaN: true }), fc.double({ min: -10.8, max: 1.9, noNaN: true }));
const notANumber = fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY);

function metres(a: readonly [number, number], b: readonly [number, number]): number {
  return haversineMeters(a[0], a[1], b[0], b[1]);
}

describe("great-circle distance", () => {
  it("is symmetric to the last bit, never negative, finite and at most half the Earth", async () => {
    await check(fc.property(point, point, (a, b) => {
      const there = metres(a, b);
      expect(there).toBe(metres(b, a));
      expect(Number.isFinite(there)).toBe(true);
      expect(there).toBeGreaterThanOrEqual(0);
      expect(there).toBeLessThanOrEqual(EARTH_HALF_CIRCUMFERENCE_M + 1e-6);
      expect(haversineKm([a[1], a[0]], [b[1], b[0]])).toBe(there / 1_000);
    }), 5000);
  });

  it("is zero from a point to itself, at the poles and on the antimeridian too", async () => {
    await check(fc.property(point, (a) => {
      expect(metres(a, a)).toBe(0);
    }));
    expect(metres([90, 0], [90, 137])).toBeLessThan(1e-6);
    expect(metres([-90, -45], [-90, 45])).toBeLessThan(1e-6);
    expect(metres([51.5, 180], [51.5, -180])).toBeLessThan(1e-6);
  });

  it("is above zero for two points one ten-millionth of a degree apart or more", async () => {
    // 1e-7 degrees is about a centimetre. Away from the poles, a longitude step is a real move.
    const step = fc.double({ min: 1e-7, max: 1, noNaN: true });
    const sign = fc.constantFrom(-1, 1);
    await check(fc.property(ukPoint, step, sign, fc.boolean(), (a, size, direction, northSouth) => {
      const b: [number, number] = northSouth ? [a[0] + size * direction, a[1]] : [a[0], a[1] + size * direction];
      expect(metres(a, b)).toBeGreaterThan(0);
    }), 5000);
  });

  it("obeys the triangle inequality", async () => {
    await check(fc.property(point, point, point, (a, b, c) => {
      // asin loses precision near the antipode: about 0.15 m in 20,000 km.
      const detour = metres(a, b) + metres(b, c);
      expect(metres(a, c)).toBeLessThanOrEqual(detour * (1 + 1e-7) + 1e-3);
    }), 5000);
  });

  it("answers a missing coordinate with a number that is not finite, never a distance", async () => {
    await check(fc.property(point, notANumber, fc.integer({ min: 0, max: 3 }), (a, bad, slot) => {
      const args = [a[0], a[1], 51.5, -0.12];
      args[slot] = bad;
      expect(Number.isFinite(haversineMeters(args[0]!, args[1]!, args[2]!, args[3]!))).toBe(false);
    }));
  });

  it("matches the sphere: one degree of latitude, a quarter turn and a half turn", async () => {
    expect(metres([0, 0], [1, 0])).toBeCloseTo(EARTH_HALF_CIRCUMFERENCE_M / 180, 6);
    expect(metres([0, 0], [0, 90])).toBeCloseTo(EARTH_HALF_CIRCUMFERENCE_M / 2, 6);
    expect(metres([90, 0], [-90, 0])).toBeCloseTo(EARTH_HALF_CIRCUMFERENCE_M, 6);
    expect(metres([0, 179.5], [0, -179.5])).toBeCloseTo(EARTH_HALF_CIRCUMFERENCE_M / 180, 6);
  });
});

describe("walking time", () => {
  const km = fc.oneof(fc.double({ min: 0, max: 200, noNaN: true }), fc.constantFrom(0, -0, 1e-12, 0.04, 0.08, 4.8, 4.8 / 60));

  it("never falls as the distance rises, at either rounding rule", async () => {
    await check(fc.property(km, km, (first, second) => {
      const [near, far] = first <= second ? [first, second] : [second, first];
      expect(legMinutes(near)).toBeLessThanOrEqual(legMinutes(far));
      expect(legMinutes(near, "run")).toBeLessThanOrEqual(legMinutes(far, "run"));
      expect(walkMinutesFromKm(near, 0)).toBeLessThanOrEqual(walkMinutesFromKm(far, 0));
      if (near > 0) expect(walkMinutesFromKm(near)).toBeLessThanOrEqual(walkMinutesFromKm(far));
    }), 5000);
  });

  it("is a whole number of minutes, at least 1 for any real walk, and a run is never slower", async () => {
    await check(fc.property(fc.double({ min: 1e-12, max: 200, noNaN: true }), (distance) => {
      for (const minutes of [legMinutes(distance), walkMinutesFromKm(distance), walkMinutesFromKm(distance, 0)]) {
        expect(Number.isInteger(minutes)).toBe(true);
        expect(minutes).toBeGreaterThanOrEqual(1);
      }
      expect(legMinutes(distance, "run")).toBeLessThanOrEqual(legMinutes(distance));
      // The route rule rounds up and the near rule rounds to nearest, so they differ by at most one minute.
      expect(legMinutes(distance) - walkMinutesFromKm(distance)).toBeGreaterThanOrEqual(0);
      expect(legMinutes(distance) - walkMinutesFromKm(distance)).toBeLessThanOrEqual(1);
    }), 5000);
  });

  it("reads no distance as no walk", async () => {
    for (const none of [0, -0, -1, Number.NaN]) {
      expect(legMinutes(none)).toBe(0);
      expect(walkMinutesFromKm(none, 0)).toBe(0);
      expect(walkMinutesFromKm(none)).toBe(1);
    }
  });
});

describe("distance labels", () => {
  // The formats the app ships: lib/legOptions.ts, lib/mapSearchAreaMatches.ts, app/stations/[slug]/page.tsx.
  const formats = [
    { roundToMetres: 10, metres: (m: number) => `${Math.max(10, m)} m`, kilometres: (k: number) => `${k.toFixed(1)} km` },
    { roundToMetres: 1, metres: (m: number) => `${m} m away`, kilometres: (k: number) => `${k.toFixed(1)} km away` },
    { roundToMetres: 10, metres: (m: number) => `${m} m`, kilometres: (k: number) => `${k.toFixed(1)} km` },
  ];
  const labelMetres = (label: string) => {
    const [, figure = "", unit = ""] = /^([\d.]+) (m|km)/.exec(label) ?? [];
    return Number(figure) * (unit === "km" ? 1_000 : 1);
  };

  it("never prints a smaller figure for a longer distance, and never prints 1000 m", async () => {
    const distance = fc.oneof(fc.double({ min: 0, max: 30_000, noNaN: true }), fc.constantFrom(994.9, 995, 999.4, 999.5, 1000, 1049.9, 1050));
    await check(fc.property(distance, distance, fc.constantFrom(...formats), (first, second, format) => {
      const [near, far] = first <= second ? [first, second] : [second, first];
      const nearLabel = formatDistance(near, format);
      const farLabel = formatDistance(far, format);
      expect(labelMetres(nearLabel)).toBeLessThanOrEqual(labelMetres(farLabel));
      expect(nearLabel.startsWith("1000 m")).toBe(false);
      expect(Math.abs(labelMetres(farLabel) - far)).toBeLessThanOrEqual(far < 1_000 ? 10 : 50.000001);
    }), 5000);
  });
});

describe("city boxes", () => {
  const cityIds = Object.keys(CITY_BOUNDS);

  it("no two city boxes overlap (every pair, exhaustive)", async () => {
    for (const [index, left] of cityIds.entries()) {
      for (const right of cityIds.slice(index + 1)) {
        const a = CITY_BOUNDS[left]!;
        const b = CITY_BOUNDS[right]!;
        const apart = a.latMax < b.latMin || b.latMax < a.latMin || a.lonMax < b.lonMin || b.lonMax < a.lonMin;
        expect(apart, `${left} and ${right}`).toBe(true);
      }
    }
  });

  it("each box is a real box, holds its own map centre, and is the box the city config carries", async () => {
    for (const id of cityIds) {
      const box = CITY_BOUNDS[id]!;
      expect(box.latMin).toBeLessThan(box.latMax);
      expect(box.lonMin).toBeLessThan(box.lonMax);
      const city = CITIES[id as CityId];
      expect(city.bounds).toEqual(box);
      const [centreLng, centreLat] = city.mapView.center;
      expect(pointInCityBounds(centreLat, centreLng, city), id).toBe(true);
      expect(cityForPoint(centreLat, centreLng)).toBe(id);
      expect(inPubMapBounds(centreLat, centreLng)).toBe(true);
    }
  });

  it("a point belongs to a city exactly when that city's box holds it, corners included", async () => {
    const inBox = fc.constantFrom(...cityIds).chain((id) => {
      const box = CITY_BOUNDS[id]!;
      return fc.tuple(
        fc.constant(id),
        fc.oneof(fc.double({ min: box.latMin, max: box.latMax, noNaN: true }), fc.constantFrom(box.latMin, box.latMax)),
        fc.oneof(fc.double({ min: box.lonMin, max: box.lonMax, noNaN: true }), fc.constantFrom(box.lonMin, box.lonMax)),
      );
    });
    await check(fc.property(inBox, ([id, pointLat, pointLng]) => {
      expect(cityForPoint(pointLat, pointLng)).toBe(id);
      const city = CITIES[id as CityId];
      expect(pointInCityBounds(pointLat, pointLng, city)).toBe(true);
      if (city.enabled) expect(nearestEnabledCity(pointLat, pointLng)).toBe(id);
    }), 5000);
    await check(fc.property(ukPoint, ([pointLat, pointLng]) => {
      const owner = cityForPoint(pointLat, pointLng);
      for (const city of Object.values(CITIES)) {
        expect(pointInCityBounds(pointLat, pointLng, city)).toBe(owner === city.id);
      }
    }), 5000);
  });

  it("the nearest city is an enabled city or nothing, for any number at all", async () => {
    const enabled = new Set<string | null>([...listEnabledCities().map((city) => city.id), null]);
    const any = fc.oneof(fc.double(), notANumber, fc.constantFrom(0, 90, -90, 180, -180, 1e308));
    await check(fc.property(any, any, (pointLat, pointLng) => {
      expect(enabled.has(nearestEnabledCity(pointLat, pointLng))).toBe(true);
      const owner = cityForPoint(pointLat, pointLng);
      expect(owner === null || owner in CITY_BOUNDS).toBe(true);
      expect(typeof inPubMapBounds(pointLat, pointLng)).toBe("boolean");
    }));
  });
});

describe("every published venue", () => {
  const london = londonCellVenues();
  const cityPacks = listPublicData("cities")
    .filter((entry) => !entry.endsWith(".json"))
    .map((city) => ({ city, rows: readPublicJson<{ rows: PackVenue[] }>("cities", city, "venues_slim.json").rows }));

  it("has a finite position inside the map and inside its own city box", async () => {
    expect(london.length).toBeGreaterThan(1000);
    for (const venue of london) {
      expect(Number.isFinite(venue.lat) && Number.isFinite(venue.lng), venue.id).toBe(true);
      expect(inPubMapBounds(venue.lat, venue.lng), venue.id).toBe(true);
      expect(cityForPoint(venue.lat, venue.lng), venue.id).toBe("london");
    }
    for (const { city, rows } of cityPacks) {
      expect(rows.length, city).toBeGreaterThan(0);
      for (const venue of rows) {
        expect(Number.isFinite(venue.lat) && Number.isFinite(venue.lng), venue.id).toBe(true);
        expect(cityForPoint(venue.lat, venue.lng), `${city} ${venue.id}`).toBe(city);
        expect(inPubMapBounds(venue.lat, venue.lng), venue.id).toBe(true);
      }
    }
  });

  it("is a finite, symmetric distance from Charing Cross, and a real walk from it", async () => {
    const origin: [number, number] = [51.5074, -0.1278];
    for (const venue of [...london, ...cityPacks.flatMap((pack) => pack.rows)]) {
      const there = metres(origin, [venue.lat, venue.lng]);
      expect(Number.isFinite(there) && there >= 0, venue.id).toBe(true);
      expect(metres([venue.lat, venue.lng], origin)).toBe(there);
      expect(legMinutes(there / 1_000)).toBeGreaterThanOrEqual(there > 0 ? 1 : 0);
    }
  });
});

describe("boxes hold their points", () => {
  it("Mercator latitude round-trips, and an opening view holds its own centre", async () => {
    const view = fc.record({
      center: fc.tuple(fc.double({ min: -180, max: 180, noNaN: true }), fc.double({ min: -84.9, max: 84.9, noNaN: true })),
      zoom: fc.double({ min: 0, max: 22, noNaN: true }),
    });
    await check(fc.property(view, (viewport) => {
      const [centreLng, centreLat] = viewport.center;
      expect(latFromMercator(mercatorY(centreLat))).toBeCloseTo(centreLat, 6);
      const box = boundsForOpeningView(viewport);
      expect(box.west).toBeLessThanOrEqual(centreLng);
      expect(box.east).toBeGreaterThanOrEqual(centreLng);
      expect(box.south).toBeLessThanOrEqual(centreLat + 1e-9);
      expect(box.north).toBeGreaterThanOrEqual(centreLat - 1e-9);
      expect(box.south).toBeGreaterThanOrEqual(-85);
      expect(box.north).toBeLessThanOrEqual(85);
    }), 5000);
  });

  it("every curated walk reaches each vertex of its own path and each of its own stops", async () => {
    const walks = curatedCrawls.flatMap((crawl) => (crawl.walk ? [{ id: crawl.id, walk: crawl.walk }] : []));
    expect(walks.length).toBeGreaterThan(0);
    for (const { id, walk } of walks) {
      const reaches = curatedWalkReach(walk);
      for (const vertex of walk.path) expect(reaches(vertex), `${id} path`).toBe(true);
      for (const stop of walk.stops) expect(reaches([stop.longitude, stop.latitude]), `${id} ${stop.name}`).toBe(true);
    }
  });

  it("the distance from a point to a path is never negative and is zero on a vertex", async () => {
    const ukLngLat = ukPoint.map(([pointLat, pointLng]): LngLat => [pointLng, pointLat]);
    await check(fc.property(fc.array(ukLngLat, { minLength: 2, maxLength: 8 }), ukLngLat, (path, from) => {
      const distance = distanceToPathMetres(from, path);
      expect(distance).toBeGreaterThanOrEqual(0);
      expect(Number.isFinite(distance)).toBe(true);
      for (const vertex of path) expect(distanceToPathMetres(vertex, path)).toBeLessThan(1e-6);
    }));
    expect(distanceToPathMetres([0, 51], [])).toBe(Number.POSITIVE_INFINITY);
    expect(distanceToPathMetres([0, 51], [[0, 51]])).toBe(Number.POSITIVE_INFINITY);
  });

  it("a coarsened viewer point stays within half a thousandth of a degree and does not move again", async () => {
    await check(fc.property(ukPoint, ([pointLat, pointLng]) => {
      const coarse = coarsenViewerPoint({ lat: pointLat, lng: pointLng });
      expect(Math.abs(coarse.lat - pointLat)).toBeLessThanOrEqual(0.0005 + 1e-12);
      expect(Math.abs(coarse.lng - pointLng)).toBeLessThanOrEqual(0.0005 + 1e-12);
      expect(coarsenViewerPoint(coarse)).toEqual(coarse);
    }));
  });
});

describe("nearest lists", () => {
  const venue = fc.record({
    id: fc.uuid(),
    latitude: fc.oneof(fc.double({ min: 51.28, max: 51.72, noNaN: true }), notANumber),
    longitude: fc.oneof(fc.double({ min: -0.55, max: 0.35, noNaN: true }), notANumber),
  });

  it("nearest ids come nearest first, hold no stranger, no repeat and no pub without a position", async () => {
    await check(fc.property(
      fc.uniqueArray(venue, { selector: (row) => row.id, maxLength: 25 }),
      fc.oneof(fc.integer({ min: -2, max: 30 }), fc.constantFrom(Number.NaN, 2.7, Number.POSITIVE_INFINITY)),
      fc.constantFrom(Number.POSITIVE_INFINITY, 0.5, 5),
      (venues, count, farthestKm) => {
        const origin: [number, number] = [-0.1278, 51.5074];
        const ids = nearestVenueIds(51.5074, -0.1278, venues, count, farthestKm);
        const byId = new Map(venues.map((row) => [row.id, row]));
        const km = ids.map((id) => haversineKm(origin, [byId.get(id)!.longitude, byId.get(id)!.latitude]));
        expect(new Set(ids).size).toBe(ids.length);
        expect(ids.length).toBeLessThanOrEqual(Math.max(0, Number.isFinite(count) ? Math.floor(count) : venues.length));
        for (const [index, distance] of km.entries()) {
          expect(Number.isFinite(distance)).toBe(true);
          expect(distance).toBeLessThanOrEqual(farthestKm);
          if (index > 0) expect(km[index - 1]!).toBeLessThanOrEqual(distance);
        }
        // The same pubs in another order give the same distances, so the answer does not hang on input order.
        const again = nearestVenueIds(51.5074, -0.1278, venues.toReversed(), count, farthestKm);
        expect(again.map((id) => haversineKm(origin, [byId.get(id)!.longitude, byId.get(id)!.latitude]))).toEqual(km);
      },
    ));
  });

  it("the pubs framed around a reader come nearest first and never pass the cap", async () => {
    await check(fc.property(fc.uniqueArray(venue, { selector: (row) => row.id, maxLength: 60 }), (rows) => {
      const framed = nearbyVenuesForMap(51.5074, -0.1278, rows as unknown as Venue[], { maxCount: 40, farthestKm: 20 });
      expect(framed.length).toBeLessThanOrEqual(40);
      const km = framed.map((row) => haversineKm([-0.1278, 51.5074], [row.longitude, row.latitude]));
      expect(km).toEqual(km.toSorted((a, b) => a - b));
      expect(km.every((distance) => distance <= 20)).toBe(true);
    }));
  });

  it("every real station is its own nearest station, and no station beats the answer", async () => {
    const { stations } = JSON.parse(readFileSync(join(process.cwd(), "data", "tfl_station_zones.json"), "utf8")) as {
      stations: { name: string; lat: number; lng: number; zone: number }[];
    };
    expect(stations.length).toBeGreaterThan(300);
    for (const station of stations) {
      expect(nearestStationZone(station.lat, station.lng, stations)?.distanceKm).toBe(0);
    }
    await check(fc.property(ukPoint, ([pointLat, pointLng]) => {
      const nearest = nearestStationZone(pointLat, pointLng, stations)!;
      const best = Math.min(...stations.map((station) => haversineMeters(pointLat, pointLng, station.lat, station.lng) / 1_000));
      expect(nearest.distanceKm).toBe(best);
    }), 300);
    expect(nearestStationZone(Number.NaN, 0, stations)).toBeNull();
    expect(nearestStationZone(51.5, 0, [])).toBeNull();
  });
});

describe("route legs", () => {
  const stop = fc.record({
    id: fc.uuid(),
    latitude: fc.double({ min: 51.28, max: 51.72, noNaN: true }),
    longitude: fc.double({ min: -0.55, max: 0.35, noNaN: true }),
    walkMinutesFromPrevious: fc.option(fc.integer({ min: 1, max: 90 }), { nil: undefined }),
  });
  const route = fc.array(stop, { maxLength: 11 });

  it("a route of N stops has N-1 legs, and each total is the sum of its legs", async () => {
    await check(fc.property(route, fc.constantFrom("walk" as const, "run" as const), (stops, pace) => {
      const summary = buildRouteLegs(stops as unknown as Venue[], pace);
      expect(summary.legs).toHaveLength(Math.max(0, stops.length - 1));
      expect(summary.totalKm).toBe(summary.legs.reduce((sum, leg) => sum + leg.distanceKm, 0));
      expect(summary.totalMinutes).toBe(summary.legs.reduce((sum, leg) => sum + leg.minutes, 0));
      expect(summary.totalKm).toBeCloseTo(polylineDistanceKm(stops.map((row): LngLat => [row.longitude, row.latitude])), 9);
      for (const leg of summary.legs) {
        expect(leg.toIndex).toBe(leg.fromIndex + 1);
        expect(leg.distanceKm).toBeGreaterThanOrEqual(0);
        if (pace === "walk" && leg.to.walkMinutesFromPrevious !== undefined) expect(leg.minutes).toBe(leg.to.walkMinutesFromPrevious);
      }
      const routed = new Map(summary.legs.map((leg) => [leg.fromIndex, leg.distanceKm * 1.3]));
      const upgraded = withRoutedDistances(summary, routed);
      expect(upgraded.totalKm).toBe(upgraded.legs.reduce((sum, leg) => sum + leg.distanceKm, 0));
      expect(upgraded.totalMinutes).toBe(upgraded.legs.reduce((sum, leg) => sum + leg.minutes, 0));
      expect(upgraded.totalKm).toBeGreaterThanOrEqual(summary.totalKm);
    }));
  });

  it("a plan's walking total is the sum of the walks shown beside its stops", async () => {
    await check(fc.property(route, (stops) => {
      const estimate = estimateStraightLinePlanWalking(stops.map((row) => ({ lat: row.latitude, lng: row.longitude })));
      expect(estimate.walkingMinutesFromPrevious).toHaveLength(stops.length);
      if (stops.length > 0) expect(estimate.walkingMinutesFromPrevious[0]).toBeNull();
      const shown = estimate.walkingMinutesFromPrevious.reduce<number>((sum, minutes) => sum + (minutes ?? 0), 0);
      expect(estimate.estimatedWalkingMinutes).toBe(shown);
      expect(estimate.legs).toHaveLength(Math.max(0, stops.length - 1));
      expect(estimate.straightLineWalkingKm).toBeCloseTo(estimate.legs.reduce((sum, leg) => sum + leg.distanceKm, 0), 9);
    }));
  });
});

describe("walk route stops in a URL", () => {
  const lngLat = fc.tuple(lng, lat).map((pair): LngLat => [pair[0], pair[1]]);

  it("round-trips every valid stop list", async () => {
    await check(fc.property(fc.array(lngLat, { maxLength: 14 }), (stops) => {
      expect(parseStops(encodeStops(stops))).toEqual(stops.map(([x, y]) => [x + 0, y + 0]));
      expect(stopPairs(stops)).toHaveLength(Math.max(0, stops.length - 1));
    }));
  });

  it("never throws on any string and returns only valid positions", async () => {
    await check(fc.property(fc.oneof(hostileText, fc.array(fc.tuple(fc.double(), fc.double()), { maxLength: 6 }).map((rows) => rows.map((row) => row.join(",")).join(";"))), (raw) => {
      const stops = parseStops(raw);
      expect(stops.every(isValidLngLat)).toBe(true);
    }), 5000);
    expect(parseStops(null)).toEqual([]);
    expect(parseStops(undefined)).toEqual([]);
  });

  it("gives one cache key to the same ordered pair, whatever the sign of zero", async () => {
    expect(legCacheKey([-0, 51.5], [0.1, 51.6])).toBe(legCacheKey([0, 51.5], [0.1, 51.6]));
    await check(fc.property(lngLat, lngLat, (from, to) => {
      expect(legCacheKey(from, to)).toBe(legCacheKey([...from], [...to]));
    }), 500);
  });
});
