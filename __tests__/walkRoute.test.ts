import { describe, expect, it } from "vitest";

import {
  legDistances,
  polylineDistanceKm,
  type LngLat,
  type WalkLeg,
} from "@/lib/walkRoute";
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

describe("legDistances", () => {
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
