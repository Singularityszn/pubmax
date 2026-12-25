// DEFECT (UX sprint, 15 Oct 2026, production): any plan request with "tube" in
// it failed before one pub was scored. inferNightContext matched /tube/ (also
// inside "YouTube") and set transportConstraints ["tube"], and the optimizer
// refused every route while that list was not empty. "cheap pints in Soho for
// 4, then home by tube" returned "No 3-stop route in Piccadilly & Soho meets
// every must-have need". A way home shapes the ending, not the route.

import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/planRouteEvidence.server", () => ({
  planPriceEvidenceForVenues: async (venues: Array<{ id: string }>) => new Map(
    venues.map((venue) => [venue.id, { pence: null, source: null, confidenceState: "unknown" as const }]),
  ),
  planOpeningSchedulesForVenues: async (venues: Array<{ id: string }>) => new Map(
    venues.map((venue) => [venue.id, null]),
  ),
  planAccessEvidenceForVenue: () => ({}),
}));

import { inferNightContext, type NightContext } from "@/lib/nightPlanning";
import {
  selectPlanGenerationCandidates,
  type ScoredPlanCandidate,
} from "@/lib/planGenerationSelection.server";
import {
  selectAnchoredGroundedPlanRoute,
  selectGroundedPlanRoute,
  type GroundedPlanRouteCandidate,
  type GroundedPlanRouteConstraints,
} from "@/lib/planRouteOptimizer";

const NOW = new Date("2026-10-15T18:00:00.000Z");
const SPRINT_REQUEST = "cheap pints in Soho for 4, then home by tube";

function routeCandidate(venueId: string, ordinal: number): GroundedPlanRouteCandidate<string> {
  return {
    value: venueId,
    venueId,
    venueName: venueId,
    score: 10 - ordinal,
    lat: 51.513 + ordinal * 0.0005,
    lng: -0.134 + ordinal * 0.0005,
    price: { pence: null, source: null, confidenceState: "unknown" },
    promoted: false,
    avoidedByReviewedSignal: false,
    access: {},
    openingSchedule: null,
  };
}

function constraints(transportConstraints: string[]): GroundedPlanRouteConstraints {
  return {
    exactArea: null,
    accessibilityNeeds: [],
    budgetLimitPence: null,
    budgetTier: null,
    groupSize: 4,
    transportConstraints,
    routeWindow: null,
    now: NOW.getTime(),
  };
}

function scoredCandidate(id: string, ordinal: number): ScoredPlanCandidate {
  return {
    venue: {
      id,
      name: `Venue ${id}`,
      area: "Soho",
      lat: 51.513 + ordinal * 0.0005,
      lng: -0.134 + ordinal * 0.0005,
      cheapestPrice: 4.5,
      amenities: { beerGarden: false, cocktails: false, food: false, liveSports: false, liveMusic: false },
      nearWater: false,
      hasStory: false,
      canonical: true,
    },
    score: 100 - ordinal,
    signalClaims: [],
  };
}

describe("reading a way home out of a plan request", () => {
  it("reads the sprint request as a tube way home, so no route rule survives it", () => {
    const { context } = inferNightContext(SPRINT_REQUEST, NOW);
    expect(context.nightArea).toBe("piccadilly-soho");
    expect(context.transportConstraints).toEqual([]);
  });

  // ONLY A WAY HOME IS DROPPED. Reading every "tube" as a way home turned a
  // stated route rule into silence: "near a tube station" took the legacy
  // candidate slice with no tube-proximity filtering, and the answer named no
  // missed need either.
  it("keeps a tube that is not a way home as a route rule", () => {
    for (const query of [
      "cheap pints near a tube station in Soho for 4",
      "step-free tube access, pints in Soho",
      "a pub by the tube in Soho",
    ]) {
      expect(inferNightContext(query, NOW).context.transportConstraints, query).toEqual(["tube"]);
    }
  });
});

describe("a tube way home never removes a pub from the route", () => {
  const candidates = ["a", "b", "c", "d"].map(routeCandidate);

  // TRANSPORT WORDS NEVER REFUSE (launch review, 30 Oct 2026). "Short walk
  // between pubs" is the most natural sentence a Londoner types, and it used to
  // 422 with no hint. A walk word is met by the optimiser's own leg rule, and a
  // tube word is a soft preference; each earns a line in the report instead.
  it("builds the route for a tube or a walk word, and says it heard each", () => {
    for (const words of [["tube"], ["walking"], ["tube", "walking"]]) {
      const result = selectGroundedPlanRoute(candidates, constraints(words));
      expect(result.ok, words.join()).toBe(true);
      if (!result.ok) continue;
      const codes = result.constraintReport.hardConstraints.map((line) => line.code);
      expect(codes.includes("short_walks"), words.join()).toBe(words.includes("walking"));
    }
    const walked = selectGroundedPlanRoute(candidates, constraints(["walking"]));
    expect(walked.ok && walked.constraintReport.hardConstraints.find((line) => line.code === "short_walks"))
      .toEqual({ code: "short_walks", status: "satisfied", message: "Short walks: every leg is under 1.6 km." });
    expect(selectAnchoredGroundedPlanRoute(candidates, constraints(["tube", "walking"]), "a"))
      .toMatchObject({ ok: true, outcome: "route" });
  });

  it("returns a route for the exact sprint request", async () => {
    const { context } = inferNightContext(SPRINT_REQUEST, NOW);
    const result = await selectPlanGenerationCandidates(
      [0, 1, 2, 3].map((ordinal) => scoredCandidate(`soho-${ordinal}`, ordinal)),
      context as NightContext,
      null,
      NOW.getTime(),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.chosen).toHaveLength(3);
  });
});
