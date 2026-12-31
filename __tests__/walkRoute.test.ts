import { describe, expect, it } from "vitest";

import {
  polylineDistanceKm,
  reachesEveryStop,
  type LngLat,
  type WalkLeg,
} from "@/lib/walkRoute";
import { legDistances, legsToLineString } from "@/lib/walkRouteDraw";
import { storedWalkLeg } from "@/lib/curatedWalkLegs.server";
import { haversineKm } from "@/lib/haversine";
import { defined } from "@/__tests__/helpers/defined";

// Two real central-London pub coordinates, [lng, lat].
const A: LngLat = [-0.1005, 51.5136];
const B: LngLat = [-0.0975, 51.5142];
const C: LngLat = [-0.0951, 51.5155];

describe("polylineDistanceKm", () => {
  it("sums every hop, so a dog-leg is longer than the straight line", () => {
    const via: LngLat = [-0.098, 51.516];
    const routed = polylineDistanceKm([A, via, B]);
    expect(routed).toBeCloseTo(haversineKm(A, via) + haversineKm(via, B), 9);
    expect(routed).toBeGreaterThan(polylineDistanceKm([A, B]));
  });
});

describe("legsToLineString", () => {
  const near = (point: LngLat, metres: number): LngLat => [point[0], point[1] + metres / 111_320];
  const street = (from: LngLat, to: LngLat, index: number): WalkLeg => ({ fromIndex: index, toIndex: index + 1, coordinates: [from, to], source: "ors" });
  const parts = (legs: WalkLeg[], stops: LngLat[]) => {
    const { features } = legsToLineString(legs, stops);
    return { lines: features.filter((f) => !f.properties?.door).map((f) => f.geometry.coordinates), doors: features.filter((f) => f.properties?.door).map((f) => f.geometry.coordinates) };
  };

  it("starts a new line where two legs end on different streets, and joins both to the pub", () => {
    const { lines, doors } = parts([street(A, near(B, -4), 0), street(near(B, 25), C, 1)], [A, B, C]);
    expect(lines).toHaveLength(2);
    expect(doors).toEqual([[near(B, 25), B].map((point) => point.map((n) => expect.closeTo(n, 5)))]);
    expect(parts([street(A, B, 0), street(near(B, 2), C, 1)], [A, B, C]).lines).toHaveLength(1);
  });

  it("puts dots from the street to a door a short way off it, and never across a missing leg", () => {
    const missing: WalkLeg = { fromIndex: 1, toIndex: 2, coordinates: [B, C], source: "straight" };
    const { lines, doors } = parts([street(near(A, 11), near(B, 40), 0), missing], [A, B, C]);
    expect(lines).toHaveLength(1);
    expect(doors).toHaveLength(1);
    expect(defined(defined(doors[0]).at(-1))).toEqual(A);
  });
});

describe("legDistances", () => {
  it("counts and reports the gap to a pub the line and its dots do not reach", () => {
    const stops = [A, B, C];
    const off = (point: LngLat, metres: number): LngLat => [point[0], point[1] - metres / 111_320];
    const leg = (from: LngLat, to: LngLat, index: number): WalkLeg => ({ fromIndex: index, toIndex: index + 1, coordinates: [from, to], source: "ors" });
    const short = [leg(A, off(B, 60), 0), leg(B, C, 1)];
    const distances = legDistances(short, stops);
    expect(distances.map(({ apart }) => apart)).toEqual([true, undefined]);
    expect(defined(distances[0]).distanceKm).toBeCloseTo(polylineDistanceKm(defined(short[0]).coordinates) + haversineKm(off(B, 60), B), 4);
    expect(reachesEveryStop({ source: "ors", legs: distances })).toBe(false);

    const dotted = [leg(A, off(B, 25), 0), leg(off(B, 25), C, 1)];
    expect(legDistances(dotted, stops).map(({ apart }) => apart)).toEqual([undefined, undefined]);
    expect(reachesEveryStop({ source: "ors", legs: legDistances(dotted, stops) })).toBe(true);
  });

  it("counts the steps to each door, so a walk is never shorter than the straight line", () => {
    const [from, to]: LngLat[] = [[-2.59291, 51.45217], [-2.59233, 51.45189]];
    const path = storedWalkLeg(from!, to!)!;
    const [leg] = legDistances([{ fromIndex: 0, toIndex: 1, coordinates: path, source: "ors" }], [from!, to!]);
    expect(defined(leg).distanceKm).toBeGreaterThanOrEqual(haversineKm(from!, to!));
  });

  it("reports each leg's measured length and source, in order", () => {
    const legs: WalkLeg[] = [
      { fromIndex: 0, toIndex: 1, coordinates: [A, [-0.098, 51.516], B], source: "ors" },
      { fromIndex: 1, toIndex: 2, coordinates: [B, C], source: "straight" },
    ];
    const distances = legDistances(legs);
    expect(distances[0]).toMatchObject({ fromIndex: 0, toIndex: 1, source: "ors" });
    expect(defined(distances[0]).distanceKm).toBeCloseTo(polylineDistanceKm(defined(legs[0]).coordinates), 9);
    expect(distances[1]).toMatchObject({ fromIndex: 1, toIndex: 2, source: "straight" });
    expect(defined(distances[1]).distanceKm).toBeCloseTo(haversineKm(B, C), 9);
  });
});
