import { describe, expect, it } from "vitest";

import { buildPlanGenerationStops, planBudgetSummary } from "@/lib/planGenerationDto";
import { inferNightContext } from "@/lib/nightPlanning";
import { defined } from "@/__tests__/helpers/defined";

const AREA = {
  name: "Test Area",
  lastReviewedAt: "2026-08-20T12:00:00.000Z",
};

function candidate(
  id: string,
  lng: number,
  options: {
    cheapestPrice?: number | null;
    distance?: number;
    reasons?: string[];
  } = {},
) {
  return {
    venue: {
      id,
      name: `Venue ${id}`,
      lat: 51.5,
      lng,
      cheapestPrice: options.cheapestPrice ?? 5,
    },
    distance: options.distance ?? 0.25,
    reasons: options.reasons ?? [],
    tonightEvents: [],
    signalClaims: [],
  };
}

function grounded<T>(value: T, pence: number) {
  return {
    value,
    price: {
      pence,
      source: {
        label: "Published menu",
        url: "https://example.com/menu",
        observedAt: "2026-08-19T12:00:00.000Z",
      },
      confidenceState: "fresh" as const,
    },
    access: {},
    opening: {
      state: "listed_open" as const,
      source: {
        label: "Published hours",
        url: "https://example.com/hours",
        observedAt: "2026-08-18T12:00:00.000Z",
      },
      warning: null,
    },
    visitWindow: {
      startsAt: "2026-08-27T18:00:00.000Z",
      endsAt: "2026-08-27T18:50:00.000Z",
    },
    constraintFlags: [{
      code: "recurring_hours_exception_warning" as const,
      message: "Check one-off changes.",
    }],
  };
}

describe("plan generation response projection", () => {
  it("keeps selected wine evidence on a priced alternative while leaving an unpriced stop unknown", () => {
    const selected = candidate("selected", -0.1, { cheapestPrice: 3 });
    const alternative = candidate("alternative", -0.099, { cheapestPrice: 4 });
    const selectedPrice = {
      venueId: "alternative",
      category: "wine" as const,
      categoryLabel: "Wine",
      priceGbp: 8,
      submittedAt: Date.parse("2026-08-27T12:00:00.000Z"),
      source: "community" as const,
    };
    const stops = buildPlanGenerationStops({
      chosen: [selected],
      candidates: [selected, { ...alternative, selectedDrinkPrice: selectedPrice }],
      groundedStops: null,
      groundedAlternatives: null,
      walkingEstimate: { legs: [], walkingMinutesFromPrevious: [null] },
      area: AREA,
      planningWeather: null,
      priceContext: { drinkCategory: "wine", zeroProof: false },
    });

    expect(defined(stops[0]).selectedDrinkPriceEvidence).toBeNull();
    expect(defined(stops[0]).alternatives[0]).toMatchObject({
      estimatedPintPricePence: null,
      priceEvidence: null,
      selectedDrinkPriceEvidence: {
        category: "wine",
        pence: 800,
        serving: null,
        source: "community",
        reportedAt: "2026-08-27T12:00:00.000Z",
      },
    });
  });

  it.each(["wine", "cocktail", "whisky"] as const)(
    "does not present pint prices as %s stop or budget prices",
    (drinkCategory) => {
      const selected = candidate("selected", -0.1, {
        cheapestPrice: 3,
        reasons: [`corroborated community ${drinkCategory} price £8.00`],
      });
      const fallback = candidate("fallback", -0.099, { cheapestPrice: 4 });
      const stops = buildPlanGenerationStops({
        chosen: [selected],
        candidates: [selected, fallback],
        groundedStops: [grounded(selected, 300)],
        groundedAlternatives: null,
        walkingEstimate: { legs: [], walkingMinutesFromPrevious: [null] },
        area: AREA,
        planningWeather: null,
        priceContext: { drinkCategory, zeroProof: false },
      });

      expect(stops[0]).toMatchObject({
        estimatedPintPricePence: null,
        priceEvidence: null,
        reason: `Close to the heart of the area, corroborated community ${drinkCategory} price £8.00.`,
      });
      expect(defined(stops[0]).alternatives[0]).toMatchObject({
        estimatedPintPricePence: null,
        priceEvidence: null,
      });

      const context = {
        ...inferNightContext("cheap wine in Soho for 2").context,
        drinkCategory,
        budgetLimitPence: 1500,
      };
      expect(planBudgetSummary(context, [300])).toMatchObject({
        estimatedPerPersonPence: null,
        estimatedCrewPence: null,
        withinLimit: null,
        basis: "selected-drink-price-unavailable",
      });
    },
  );

  it("projects grounded evidence, provenance, and the selected grounded alternatives", () => {
    const selected = {
      ...candidate("selected", -0.1, {
        distance: 0.65,
        reasons: ["matches budget", "has live music", "third reason"],
      }),
      tonightEvents: [{
        title: "Thursday quiz",
        observedAt: "2026-08-21T12:00:00.000Z",
        source: { label: "Venue calendar" },
      }],
      signalClaims: [{
        publisher: "Venue operator",
        claim: "Garden open",
        observedAt: "2026-08-22T12:00:00.000Z",
      }],
    };
    const selectedGrounded = grounded(selected, 525);
    const groundedAlternativeValue = candidate("grounded-alt", -0.099);
    const groundedAlternative = grounded(groundedAlternativeValue, 475);
    const unusedFallback = candidate("unused-fallback", -0.1005);

    const stops = buildPlanGenerationStops({
      chosen: [selected],
      candidates: [selected, unusedFallback],
      groundedStops: [selectedGrounded],
      groundedAlternatives: [[groundedAlternative]],
      walkingEstimate: {
        legs: [],
        walkingMinutesFromPrevious: [null],
      },
      area: AREA,
      planningWeather: {
        condition: "Light rain",
        observedAt: "2026-08-23T12:00:00.000Z",
        source: { publisher: "Met Office" },
      },
      priceContext: { drinkCategory: null, zeroProof: false },
    });

    expect(stops).toHaveLength(1);
    expect(stops[0]).toMatchObject({
      venueId: "selected",
      venueName: "Venue selected",
      position: 0,
      walkingMinutesFromPrevious: null,
      distanceKm: 0.65,
      estimatedPintPricePence: 525,
      priceEvidence: selectedGrounded.price,
      accessEvidence: selectedGrounded.access,
      evidence: ["matches budget", "has live music", "third reason"],
      constraintFlags: selectedGrounded.constraintFlags,
      operationalEvidence: {
        openingAtVisit: "listed_open",
        openingSource: selectedGrounded.opening.source,
        visitWindow: selectedGrounded.visitWindow,
        transportBasis: "direct-distance at 4.8 km/h plus 5 minutes uncertainty per leg",
      },
      reason: "0.7 km from the area centre, matches budget, has live music.",
      alternatives: [{
        venueId: "grounded-alt",
        venueName: "Venue grounded-alt",
        estimatedPintPricePence: 475,
        priceEvidence: groundedAlternative.price,
        accessEvidence: groundedAlternative.access,
        constraintFlags: groundedAlternative.constraintFlags,
        operationalEvidence: {
          openingAtVisit: "listed_open",
          openingSource: groundedAlternative.opening.source,
          visitWindow: groundedAlternative.visitWindow,
          transportBasis: "direct-distance at 4.8 km/h plus 5 minutes uncertainty per leg",
        },
      }],
    });
    expect(defined(stops[0]).alternatives.map((alternative) => alternative.venueId))
      .not.toContain("unused-fallback");
    expect(defined(stops[0]).provenance).toEqual([
      { kind: "venue_dataset", label: "PUBMAXX venue record for Venue selected" },
      { kind: "night_signal", label: "Venue calendar: Thursday quiz", asOf: "2026-08-21T12:00:00.000Z" },
      { kind: "night_signal", label: "Venue operator: Garden open", asOf: "2026-08-22T12:00:00.000Z" },
      { kind: "night_signal", label: "Published hours", asOf: "2026-08-18T12:00:00.000Z" },
      { kind: "night_signal", label: "Met Office: Light rain", asOf: "2026-08-23T12:00:00.000Z" },
    ]);
  });

  it("offers a cheap ask its cheapest priced alternatives, not only the nearest", () => {
    const selected = candidate("selected", -0.1, { cheapestPrice: 5.2 });
    const unpriced = candidate("near-unpriced", -0.0998);
    const project = (priceContext: Parameters<typeof buildPlanGenerationStops>[0]["priceContext"]) => buildPlanGenerationStops({
      chosen: [selected],
      candidates: [
        candidate("nearest-dear", -0.0999, { cheapestPrice: 6.9 }),
        { ...unpriced, venue: { ...unpriced.venue, cheapestPrice: null } },
        candidate("far-cheap", -0.097, { cheapestPrice: 5.1 }),
        candidate("middle", -0.0985, { cheapestPrice: 6.4 }),
      ],
      groundedStops: null,
      groundedAlternatives: null,
      walkingEstimate: { legs: [], walkingMinutesFromPrevious: [null] },
      area: AREA,
      planningWeather: null,
      priceContext,
    });
    const ids = (priceContext: Parameters<typeof project>[0]) => defined(project(priceContext)[0]).alternatives.map(({ venueId }) => venueId);
    expect(ids({ drinkCategory: null, zeroProof: false, budget: "value", budgetLimitPence: null })).toEqual(["far-cheap", "middle"]);
    expect(ids({ drinkCategory: null, zeroProof: false, budget: "standard", budgetLimitPence: 2000 })).toEqual(["far-cheap", "middle"]);
    expect(ids({ drinkCategory: null, zeroProof: false, budget: "standard", budgetLimitPence: null })).toEqual(["nearest-dear", "near-unpriced"]);
  });
});
