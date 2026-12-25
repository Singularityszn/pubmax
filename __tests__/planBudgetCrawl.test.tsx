import { describe, expect, it } from "vitest";

import {
  planBudgetLedger,
} from "@/lib/planBudgetCrawl";
import { planStopListedPintFallback, type PlanPintPriceEvidence } from "@/lib/planPintPrice";
import {
  selectGroundedPlanRoute,
  type GroundedPlanRouteCandidate,
  type GroundedPlanRouteConstraints,
} from "@/lib/planRouteOptimizer";

// The £20 crawl (launch plan section 3): the chip feeds the ONE budget path the
// generator already has, the route's listed pints fit the total at one pint a
// stop, the result says whether that total fits, and a budget
// nothing fits names the cheapest route found and its total.

const NOW = Date.parse("2026-10-26T12:00:00.000Z");

function pintQuote(venueId: string, pence: number, observedAt: string | null): PlanPintPriceEvidence {
  return { venueId, pence, serving: "pint", source: { label: "Pub menu", url: "https://example.com/menu", observedAt } };
}

function candidate(id: string, score: number, pence: number | null, dLat = 0): GroundedPlanRouteCandidate<string> {
  return {
    value: id,
    venueId: id,
    venueName: `The ${id}`,
    score,
    lat: 51.5 + dLat,
    lng: -0.1,
    price: pence === null
      ? { pence: null, source: null, confidenceState: "unknown" }
      : {
        pence,
        confidenceState: "fresh",
        source: { label: "Pint Prices", url: "https://example.com/menu", observedAt: "2026-10-02T12:00:00.000Z" },
      },
    promoted: false,
    avoidedByReviewedSignal: false,
    access: {},
    openingSchedule: null,
  };
}

function constraints(budgetLimitPence: number | null): GroundedPlanRouteConstraints {
  return {
    stopCount: 3,
    budgetLimitPence,
    budgetTier: "standard",
    exactArea: null,
    accessibilityNeeds: [],
    groupSize: null,
    transportConstraints: [],
    routeWindow: null,
    now: NOW,
  };
}

describe("the generator chooses stops whose listed pints fit", () => {
  const pool = [
    candidate("dear-1", 100, 700),
    candidate("dear-2", 99, 720),
    candidate("dear-3", 98, 690),
    candidate("cheap-1", 10, 450),
    candidate("cheap-2", 9, 520),
    candidate("cheap-3", 8, 610),
    candidate("unpriced", 200, null),
  ];

  it("fits: every stop carries a listed pint and the total is inside £20", () => {
    const result = selectGroundedPlanRoute(pool, constraints(2000));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.stops.every((stop) => stop.price.source !== null)).toBe(true);
    const total = result.stops.reduce((sum, stop) => sum + stop.price.pence!, 0);
    expect(total).toBeLessThanOrEqual(2000);
    expect(result.stops.map((stop) => stop.venueId)).not.toContain("unpriced");
  });
});

describe("the ledger total", () => {
  const stops = [
    { venueId: "crown", venueName: "The Crown", pricePence: 480, priceKind: "listed" as const, pintPriceEvidence: pintQuote("crown", 480, "2026-10-02") },
    { venueId: "ship", venueName: "The Ship", pricePence: 510, priceKind: "listed" as const, pintPriceEvidence: pintQuote("ship", 510, null) },
    { venueId: "lamb", venueName: "The Lamb", pricePence: 600, priceKind: "listed" as const, pintPriceEvidence: pintQuote("lamb", 600, "2026-09-14") },
  ];

  it("says a total over the budget is over it", () => {
    const ledger = planBudgetLedger(stops, 1500);
    expect(ledger.fits).toBe(false);
    expect(ledger.summary).toBe("£15.90 for one pint at each stop, over your £15.00.");
  });

  it("keeps the amount and limit comparison when the same price evidence belongs to another venue", () => {
    const ledger = planBudgetLedger([
      stops[0]!,
      { ...stops[1]!, pintPriceEvidence: pintQuote("crown", 510, "2026-10-02") },
    ], 2000);
    expect(ledger).toMatchObject({ totalPence: 990, fits: true, allPintServingsKnown: false });
    expect(ledger.summary).toBe("£9.90 in listed prices, inside your £20.00.");
  });

  it("never sums an estimate or a missing figure into a total", () => {
    const ledger = planBudgetLedger(
      [stops[0]!, { venueId: "guess", venueName: "The Guess", pricePence: 400, priceKind: "estimated" }, stops[2]!],
      2000,
    );
    expect(ledger).toMatchObject({ totalPence: null, fits: null });
    expect(ledger.summary).toBe("No total yet: a stop has no listed pint price, so we cannot say it fits £20.00.");
  });
});

describe("the venue-listed fallback", () => {
  const venue = {
    id: "rochester",
    name: "The Rochester Castle",
    listedPint: {
      pence: 243,
      sourceUrl: "https://example.com/rochester",
      sourceLabel: "Pint Prices",
      observedAt: "2026-10-02T12:00:00.000Z",
    },
  };

  it("yields to the stop's own price, a drink pick and a zone estimate", () => {
    expect(planStopListedPintFallback(
      { venueId: "rochester", estimatedPintPricePence: 500 }, venue, false,
    )).toBeNull();
    expect(planStopListedPintFallback(
      { venueId: "rochester", selectedDrinkPriceEvidence: { pence: 350 } }, venue, false,
    )).toBeNull();
    expect(planStopListedPintFallback({ venueId: "rochester" }, venue, true)).toBeNull();
    expect(planStopListedPintFallback({ venueId: "rochester" }, { id: "rochester", name: "The Rochester Castle" }, false)).toBeNull();
  });
});
