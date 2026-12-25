import { describe, expect, it } from "vitest";

import type { PlanRouteTotals } from "@/lib/planIntelligence";
import {
  planRouteTotalsLabel,
  routedKmByFromIndex,
  upgradeRouteSummary,
} from "@/lib/planRouteTotalsClient";
import { buildRouteLegs } from "@/lib/routeLegs";
import type { Venue } from "@/lib/venues";

function venue(id: string, lat: number, lng: number): Venue {
  return {
    id,
    name: id,
    latitude: lat,
    longitude: lng,
  } as Venue;
}

describe("planRouteTotalsClient", () => {
  it("prints the plan's own straight-line total", () => {
    const totals: PlanRouteTotals = {
      stopCount: 3,
      straightLineWalkingKm: 1.2,
      estimatedWalkingMinutes: 18,
      distanceBasis: "straight-line",
    };
    expect(planRouteTotalsLabel(totals)).toBe("18 min walk total · 1.2 km, straight-line");
  });

  it("upgrades a straight summary with routed leg distances", () => {
    const route = [venue("a", 51.5, -0.12), venue("b", 51.51, -0.11), venue("c", 51.52, -0.1)];
    const straight = buildRouteLegs(route);
    const upgraded = upgradeRouteSummary(straight, [
      { fromIndex: 0, toIndex: 1, distanceKm: 0.9, source: "ors" },
      { fromIndex: 1, toIndex: 2, distanceKm: 1.1, source: "ors" },
    ]);
    expect(upgraded.distanceBasis).toBe("routed");
    expect(upgraded.totalKm).toBeCloseTo(2.0, 5);
    expect(routedKmByFromIndex([{ fromIndex: 0, toIndex: 1, distanceKm: 0, source: "straight" }]).size).toBe(0);
  });
});

describe("planRouteTotalsLabel street totals", () => {
  it("says a street total walks along mapped streets and prints no straight-line km beside it", () => {
    const totals: PlanRouteTotals = { stopCount: 3, straightLineWalkingKm: 1.2, estimatedWalkingMinutes: 22, distanceBasis: "street" };
    expect(planRouteTotalsLabel(totals)).toBe("22 min walk total along mapped streets");
    expect(planRouteTotalsLabel({ ...totals, distanceBasis: "straight-line" })).toBe("22 min walk total · 1.2 km, straight-line");
  });
});
