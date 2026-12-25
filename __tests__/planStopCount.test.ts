import { describe, expect, it } from "vitest";

import { inferNightContext } from "@/lib/nightPlanning";
import { cleanCreatePlan } from "@/lib/plan";
import {
  DEFAULT_PLAN_STOP_COUNT,
  inferPlanStopCount,
} from "@/lib/planStopCount";
import {
  selectAnchoredGroundedPlanRoute,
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

describe("reading a stop count out of free text", () => {
  it.each([
    ["one pub in Clapham", 1],
    ["2 pubs in Soho", 2],
    ["just two stops tonight", 2],
    ["three venues in Camden", 3],
    ["big crawl in Shoreditch", 6],
    ["10 pubs in Soho", 10],
    ["ten stops in Camden", 10],
  ])("reads %s as %i stops", (query, expected) => {
    expect(inferPlanStopCount(query)).toBe(expected);
  });

  it("never reads a GROUP size as a stop count", () => {
    // The captain's own case: "for 2" is two drinkers, not two pubs.
    expect(inferPlanStopCount("quiet in Clapham for 2")).toBe(DEFAULT_PLAN_STOP_COUNT);
    expect(inferPlanStopCount("party of two in Soho")).toBe(DEFAULT_PLAN_STOP_COUNT);
    const inferred = inferNightContext("quiet in Clapham for 2");
    expect(inferred.context.groupSize).toBe(2);
    expect(inferred.context.stopCount).toBe(DEFAULT_PLAN_STOP_COUNT);
  });
});

describe("the generator respects the count it was given", () => {
  it.each([1, 2, 3])("builds exactly %i grounded stops", (stopCount) => {
    const candidates = Array.from({ length: 5 }, (_, index) => candidate(`venue-${index}`));
    const result = selectGroundedPlanRoute(candidates, constraints({ stopCount } as Partial<GroundedPlanRouteConstraints>));

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.stops).toHaveLength(stopCount);
    expect(new Set(result.stops.map((stop) => stop.venueId)).size).toBe(stopCount);
  });

  it("keeps the accepted pub as the whole route when one stop is asked for", () => {
    const candidates = [candidate("anchor"), candidate("other")];
    const result = selectAnchoredGroundedPlanRoute(
      candidates,
      constraints({ stopCount: 1 } as Partial<GroundedPlanRouteConstraints>),
      "anchor",
    );

    expect(result.ok).toBe(true);
    if (!result.ok || result.outcome !== "route") throw new Error("expected a one-stop route outcome");
    expect(result.stops.map((stop) => stop.venueId)).toEqual(["anchor"]);
  });

  it("never invents a venue to fill a stop", () => {
    // One eligible pub cannot answer a two-stop ask, and scarcity is the answer.
    const result = selectGroundedPlanRoute(
      [candidate("only-one")],
      constraints({ stopCount: 2 } as Partial<GroundedPlanRouteConstraints>),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.eligibleCandidateCount).toBe(1);
  });
});

describe("the request boundary admits one and two", () => {
  it("creates a one-stop and a two-stop Plan, as it always could server-side", () => {
    const base = {
      title: "Meetup",
      creatorName: "Karan",
      startTime: "2026-07-20T18:00:00.000Z",
    };
    expect(cleanCreatePlan({ ...base, stops: [{ venueId: "a", venueName: "A" }] })?.stops).toHaveLength(1);
    expect(cleanCreatePlan({
      ...base,
      stops: [{ venueId: "a", venueName: "A" }, { venueId: "b", venueName: "B" }],
    })?.stops).toHaveLength(2);
  });
});
