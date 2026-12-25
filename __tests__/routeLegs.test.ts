import { describe, it, expect } from "vitest";

import {
  buildRouteLegs,
  legMinutes,
  poisOnLeg,
  withRoutedDistances,
  ON_THE_WAY_KM,
  type RouteLeg,
} from "@/lib/routeLegs";
import type { Venue } from "@/lib/venues";
import type { Poi } from "@/lib/pois";
import { defined } from "@/__tests__/helpers/defined";

// Minimal Venue fixture — routeLegs only reads id/name/latitude/longitude.
function v(id: string, name: string, longitude: number, latitude: number): Venue {
  return { id, name, latitude, longitude } as Venue;
}

// Minimal Poi fixture.
function poi(id: string, category: Poi["category"], lng: number, lat: number): Poi {
  return { id, name: id, category, coordinates: [lng, lat] };
}

describe("buildRouteLegs", () => {
  it("builds one leg per adjacent pair, in order", () => {
    const route = [
      v("a", "A", -0.1, 51.5),
      v("b", "B", -0.101, 51.501),
      v("c", "C", -0.11, 51.51),
    ];
    const summary = buildRouteLegs(route);
    expect(summary.legs).toHaveLength(2);
    expect(defined(summary.legs[0]).fromIndex).toBe(0);
    expect(defined(summary.legs[0]).toIndex).toBe(1);
    expect(defined(summary.legs[1]).fromIndex).toBe(1);
    expect(defined(summary.legs[1]).toIndex).toBe(2);
  });

  it("sums leg distance and minutes into the route total", () => {
    const route = [
      v("a", "A", -0.1, 51.5),
      v("b", "B", -0.101, 51.501),
      v("c", "C", -0.11, 51.51),
    ];
    const summary = buildRouteLegs(route);
    const expectedKm = summary.legs.reduce((s, l) => s + l.distanceKm, 0);
    const expectedMin = summary.legs.reduce((s, l) => s + l.minutes, 0);
    expect(summary.totalKm).toBeCloseTo(expectedKm, 6);
    expect(summary.totalMinutes).toBe(expectedMin);
  });
});

describe("withRoutedDistances", () => {
  const route = [
    v("a", "A", -0.1, 51.5),
    v("b", "B", -0.101, 51.501),
    v("c", "C", -0.11, 51.51),
  ];

  it("marks the total routed only when EVERY leg is routed", () => {
    const straight = buildRouteLegs(route);
    const partial = withRoutedDistances(straight, new Map([[0, 0.9]]));
    expect(partial.distanceBasis).toBe("straight-line");
    const full = withRoutedDistances(straight, new Map([[0, 0.9], [1, 1.4]]));
    expect(full.distanceBasis).toBe("routed");
    expect(full.totalKm).toBeCloseTo(0.9 + 1.4, 9);
    expect(full.totalMinutes).toBe(
      legMinutes(0.9, "walk") + legMinutes(1.4, "walk"),
    );
  });
});

describe("poisOnLeg", () => {
  const leg: RouteLeg = {
    fromIndex: 0,
    toIndex: 1,
    from: v("a", "A", -0.09, 51.505), // Borough Market-ish
    to: v("b", "B", -0.08, 51.506),
    distanceKm: 1,
    minutes: 15,
    pace: "walk",
  };

  it("includes an eligible-category POI within range of an endpoint", () => {
    const near = poi("market-1", "market", -0.0901, 51.5051); // ~a few metres from `from`
    const results = poisOnLeg(leg, [near]);
    expect(results).toHaveLength(1);
    expect(defined(results[0]).poi.id).toBe("market-1");
    expect(defined(results[0]).km).toBeLessThanOrEqual(ON_THE_WAY_KM);
  });

  it("excludes ineligible categories even when very close (tube/rail/park/sight)", () => {
    const tube = poi("tube-1", "tube", -0.09, 51.505);
    const park = poi("park-1", "park", -0.09, 51.505);
    const sight = poi("sight-1", "sight", -0.09, 51.505);
    expect(poisOnLeg(leg, [tube, park, sight])).toHaveLength(0);
  });
});
