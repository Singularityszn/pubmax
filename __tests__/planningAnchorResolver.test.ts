import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  resolvePlanningAnchor,
  type ResolvePlanningAnchorDeps,
  type ResolvePlanningAnchorInput,
} from "@/lib/planningAnchor.server";
import type { Venue } from "@/lib/venues";

const NOW = Date.parse("2026-07-24T18:00:00.000Z");

// Soho coordinates so nearestNightPatch resolves to "soho" and the venue sits
// in a real London Night Area.
function fakeVenue(overrides: Partial<Venue> = {}): Venue {
  return {
    id: "venue-soho-anchor",
    name: "The Anchor Tavern",
    address: "1 Dean Street, Soho",
    latitude: 51.5136,
    longitude: -0.1365,
    primaryBorough: "Westminster",
    visibleBoroughs: ["Westminster"],
    prices: [],
    cheapestPrice: 5.2,
    cheapestPint: "Lager",
    averagePrice: 5.8,
    hasStory: false,
    latestContributorPrice: null,
    latestContributorAt: null,
    amenities: {
      food: false,
      cocktails: false,
      beerGarden: false,
      liveSports: false,
      liveMusic: false,
      pubQuiz: false,
      darts: false,
      pool: false,
      happyHour: false,
      karaoke: false,
      nonAlcoholic: false,
    },
    website: "",
    bookingLink: "",
    imageUrl: "",
    description: "",
    dataQualityNotes: [],
    sourceDatasets: [],
    curation: {},
    ...overrides,
  };
}

function baseInput(overrides: Partial<ResolvePlanningAnchorInput> = {}): ResolvePlanningAnchorInput {
  return {
    cityId: "london",
    venueId: "venue-soho-anchor",
    startsAt: "2026-07-24T20:00:00.000Z",
    acceptedArea: { kind: "night-patch", id: "soho" },
    now: NOW,
    ...overrides,
  };
}

function deps(venue: Venue | null, overrides: Partial<ResolvePlanningAnchorDeps> = {}): Partial<ResolvePlanningAnchorDeps> {
  return {
    loadVenue: async () => venue,
    resolveAlias: async (id) => id,
    matchesCity: () => true,
    ...overrides,
  };
}

describe("resolvePlanningAnchor — resolved anchor", () => {
  it("returns a canonical, privacy-safe anchor for an accepted Venue", async () => {
    const result = await resolvePlanningAnchor(baseInput(), deps(fakeVenue()));
    expect(result).toMatchObject({
      status: "resolved",
      display: {
        venueId: "venue-soho-anchor",
        venueName: "The Anchor Tavern",
        areaName: "Soho",
        startLabel: "2026-07-24T20:00:00.000Z",
        priceEvidence: { kind: "price", label: "£5.20", observedAt: null, freshnessKind: "dataset-generated" },
        budgetCompatible: true,
        accessibilityCompatible: true,
      },
      canonical: {
        cityId: "london",
        venueId: "venue-soho-anchor",
        acceptedArea: { kind: "night-patch", id: "soho" },
        coordinates: { lat: 51.5136, lng: -0.1365 },
        startsAt: "2026-07-24T20:00:00.000Z",
        priceFreshnessKind: "dataset-generated",
      },
    });
    if (result.status === "resolved") {
      expect(result.canonical.nightAreaSlug).toEqual(expect.any(String));
      expect(typeof result.display.routeWindowOk).toBe("boolean");
    }
  });

  it("recomputes price from a contributor drop as provider-observed", async () => {
    const venue = fakeVenue({
      latestContributorPrice: 4.9,
      latestContributorAt: "2026-07-23T21:00:00.000Z",
    });
    const result = await resolvePlanningAnchor(baseInput(), deps(venue));
    expect(result.status === "resolved" && result.display.priceEvidence).toMatchObject({
      label: "£4.90",
      observedAt: "2026-07-23T21:00:00.000Z",
      freshnessKind: "provider-observed",
    });
  });
});

describe("resolvePlanningAnchor — conflicts", () => {
  it("ANCHOR_CITY_MISMATCH when the Venue is not in the city", async () => {
    const result = await resolvePlanningAnchor(baseInput(), deps(fakeVenue(), { matchesCity: () => false }));
    expect(result).toMatchObject({ status: "conflict", code: "ANCHOR_CITY_MISMATCH" });
  });

  it("ANCHOR_OPENING_CONFLICT only when opening evidence says closed", async () => {
    const result = await resolvePlanningAnchor(baseInput(), deps(fakeVenue(), { openingForWindow: () => "closed" }));
    expect(result).toMatchObject({ status: "conflict", code: "ANCHOR_OPENING_CONFLICT" });
  });

  it("ANCHOR_BUDGET_CONFLICT when the cheapest known price is over budget", async () => {
    const result = await resolvePlanningAnchor(
      baseInput({ budgetPerPersonPence: 400 }),
      deps(fakeVenue({ cheapestPrice: 5.2 })),
    );
    expect(result).toMatchObject({ status: "conflict", code: "ANCHOR_BUDGET_CONFLICT" });
  });

  it("ANCHOR_ACCESS_CONFLICT when step-free access is required but not known", async () => {
    const result = await resolvePlanningAnchor(
      baseInput({ requiresStepFreeAccess: true }),
      deps(fakeVenue({ accessibility: undefined })),
    );
    expect(result).toMatchObject({ status: "conflict", code: "ANCHOR_ACCESS_CONFLICT" });

    const ok = await resolvePlanningAnchor(
      baseInput({ requiresStepFreeAccess: true }),
      deps(fakeVenue({ accessibility: { stepFree: true } })),
    );
    expect(ok.status).toBe("resolved");
  });
});
