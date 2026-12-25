import { describe, expect, it } from "vitest";
import {
  selectGroundedPlanRoute,
  type GroundedPlanRouteCandidate,
  type GroundedPlanRouteConstraints,
} from "@/lib/planRouteOptimizer";

const NOW = Date.parse("2026-10-26T12:00:00.000Z");

function candidate(id: string, score: number, pence: number): GroundedPlanRouteCandidate<string> {
  return {
    value: id, venueId: id, venueName: id, score, lat: 51.5, lng: -0.1,
    price: {
      pence, confidenceState: "fresh",
      source: { label: "Pub menu", url: "https://example.com/menu", observedAt: "2026-10-25T12:00:00.000Z" },
    },
    promoted: false, avoidedByReviewedSignal: false, access: {}, openingSchedule: null,
  };
}

function constraints(stopCount: number): GroundedPlanRouteConstraints {
  return {
    stopCount, budgetLimitPence: stopCount * 400, budgetTier: "standard",
    exactArea: null, accessibilityNeeds: [], groupSize: null,
    transportConstraints: [], routeWindow: null, now: NOW,
  };
}

function pool(affordableCount: number): GroundedPlanRouteCandidate<string>[] {
  return [
    ...Array.from({ length: 14 }, (_, index) => candidate(`popular-${index}`, 100 - index, 600)),
    ...Array.from({ length: affordableCount }, (_, index) => candidate(`affordable-${index}`, 10 - index, 400)),
  ];
}

describe("budget routes beyond the highest-scoring pubs", () => {
  it.each([2, 3, 4, 5, 6])("finds an affordable %i-stop route", (stopCount) => {
    const result = selectGroundedPlanRoute(pool(stopCount), constraints(stopCount));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.stops).toHaveLength(stopCount);
    expect(result.stops.every((stop) => stop.venueId.startsWith("affordable-"))).toBe(true);
    expect(result.stops.reduce((total, stop) => total + stop.price.pence!, 0)).toBe(stopCount * 400);
  });

  it.each(["missing-price", "over-budget", "long-walk", "opening-hours"])(
    "keeps the hard refusal for %s", (refusal) => {
      const candidates = pool(3).map((stop) => refusal === "missing-price" && stop.venueId.startsWith("affordable-")
        ? { ...stop, price: { pence: null, source: null, confidenceState: "unknown" as const } }
        : stop);
      const result = selectGroundedPlanRoute(candidates, {
        ...constraints(3),
        ...(refusal === "over-budget" ? { budgetLimitPence: 1199 } : {}),
        ...(refusal === "long-walk" ? { streetWalkKm: () => 2 } : {}),
        ...(refusal === "opening-hours" ? {
          routeWindow: { startsAt: "2026-10-26T19:00:00.000Z", endsAt: "2026-10-26T23:00:00.000Z" },
        } : {}),
      });
      expect(result.ok).toBe(false);
    },
  );
});
