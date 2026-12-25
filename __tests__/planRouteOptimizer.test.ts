import { describe, expect, it } from "vitest";

import {
  PLAN_STOP_MINUTES,
  selectGroundedPlanRoute,
  type GroundedPlanRouteCandidate,
  type GroundedPlanRouteConstraints,
} from "@/lib/planRouteOptimizer";

const NOW = Date.parse("2026-07-20T12:00:00.000Z");

function constraints(
  overrides: Partial<GroundedPlanRouteConstraints> = {},
): GroundedPlanRouteConstraints {
  return {
    exactArea: null,
    accessibilityNeeds: [],
    budgetLimitPence: null,
    budgetTier: null,
    groupSize: null,
    transportConstraints: [],
    routeWindow: null,
    now: NOW,
    ...overrides,
  };
}

function candidate(
  venueId: string,
  options: Partial<GroundedPlanRouteCandidate<string>> = {},
): GroundedPlanRouteCandidate<string> {
  return {
    value: venueId,
    venueId,
    venueName: venueId,
    score: 1,
    lat: 51.5,
    lng: -0.1,
    price: { pence: null, source: null, confidenceState: "unknown" },
    promoted: false,
    avoidedByReviewedSignal: false,
    access: {},
    openingSchedule: null,
    ...options,
  };
}

describe("selectGroundedPlanRoute", () => {
  it.each([4, 5, 6, 10])("selects exactly %i distinct grounded stops", (stopCount) => {
    const candidates = Array.from({ length: stopCount + 1 }, (_, index) => candidate(`venue-${index}`));
    const result = selectGroundedPlanRoute(candidates, constraints({ stopCount } as Partial<GroundedPlanRouteConstraints>));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.stops).toHaveLength(stopCount);
    expect(new Set(result.stops.map((stop) => stop.venueId)).size).toBe(stopCount);
    expect(result.alternatives).toHaveLength(stopCount);
    expect(result.timing.scheduledRouteMinutes).toBeGreaterThan(PLAN_STOP_MINUTES * stopCount);
  });

  it("deduplicates repeated venue candidates before choosing a route", () => {
    const result = selectGroundedPlanRoute(
      [candidate("a", { score: 10 }), candidate("a", { score: 1 }), candidate("b"), candidate("c")],
      constraints(),
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.stops.map((stop) => stop.venueId)).toEqual(["a", "b", "c"]);
  });

  it("fails closed when a dated route lacks opening evidence", () => {
    const result = selectGroundedPlanRoute(
      [candidate("a"), candidate("b"), candidate("c"), candidate("d")],
      constraints({
        routeWindow: {
          startsAt: "2026-07-20T16:30:00.000Z",
          endsAt: "2026-07-20T20:30:00.000Z",
        },
      }),
    );

    expect(result.ok).toBe(false);
  });
});

describe("selectGroundedPlanRoute street walks", () => {
  // Three pubs about 0.75 km apart in a straight line, so every leg passes the
  // 1.6 km cap and the 3 km route cap along the straight line.
  const a = candidate("a", { score: 10, lat: 51.5, lng: -0.1 });
  const b = candidate("b", { score: 10, lat: 51.5, lng: -0.089 });
  const c = candidate("c", { score: 10, lat: 51.5, lng: -0.078 });
  const d = candidate("d", { score: 9, lat: 51.505, lng: -0.095 });

  it("refuses a leg the street walk puts over the cap, though the straight line passes it", () => {
    const straightOnly = selectGroundedPlanRoute([a, b, c, d], constraints());
    expect(straightOnly.ok && straightOnly.stops.map((stop) => stop.venueId)).toEqual(["a", "b", "c"]);

    // b to c is a 2.1 km walk: the river is in the way.
    const streetWalkKm = (from: string, to: string) => ([from, to].sort().join("|") === "b|c" ? 2.1 : null);
    const withStreets = selectGroundedPlanRoute([a, b, c, d], constraints({ streetWalkKm }));
    expect(withStreets.ok).toBe(true);
    if (!withStreets.ok) return;
    const order = withStreets.stops.map((stop) => stop.venueId);
    for (let index = 1; index < order.length; index += 1) {
      expect([order[index - 1], order[index]].sort().join("|")).not.toBe("b|c");
    }
  });

  it("times the crawl from the street walk and keeps the straight-line figure straight", () => {
    const streetWalkKm = () => 1.2;
    const straight = selectGroundedPlanRoute([a, b, c], constraints());
    const street = selectGroundedPlanRoute([a, b, c], constraints({ streetWalkKm }));
    expect(straight.ok && street.ok).toBe(true);
    if (!straight.ok || !street.ok) return;
    // 1.2 km at 4.8 km/h is 15 minutes a leg.
    expect(street.timing.walkingMinutes).toBe(30);
    expect(street.timing.walkingMinutes).toBeGreaterThan(straight.timing.walkingMinutes);
    expect(street.timing.straightLineWalkingKm).toBeCloseTo(straight.timing.straightLineWalkingKm, 9);
  });
});
