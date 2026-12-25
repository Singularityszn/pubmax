import { describe, expect, it } from "vitest";

import {
  rankConciergeVenues,
  type ConciergeVenue,
} from "@/lib/concierge/rank";

function venue(
  id: string,
  overrides: Partial<ConciergeVenue> = {},
): ConciergeVenue {
  return {
    id,
    name: `Venue ${id}`,
    area: "City of London",
    lat: 51.51,
    lng: -0.09,
    cheapestPrice: 6.5,
    priceSource: "Pub menu",
    priceObservedAt: "2026-01-01",
    amenities: {
      beerGarden: false,
      cocktails: false,
      food: false,
      liveSports: false,
      liveMusic: false,
    },
    nearWater: false,
    hasStory: false,
    canonical: true,
    ...overrides,
  };
}

describe("rankConciergeVenues", () => {
  it("does not place a Westminster pub in Soho because it pours Soho Lager", () => {
    const results = rankConciergeVenues([
      venue("blue-boar", {
        name: "Blue Boar Pub", area: "Westminster", lat: 51.4996, lng: -0.132244,
        searchText: "blue boar pub 45 tothill st london westminster soho lager",
        drinkText: "soho lager",
      }),
      venue("soho", { name: "Comptons of Soho", area: "Westminster", searchText: "comptons of soho" }),
    ], { mood: [], groupSize: 2, area: "Soho" });
    expect(results.map((row) => row.venue.id)).toEqual(["soho"]);
  });

  it("deterministically chooses a quiet, inexpensive Bank option", () => {
    const candidates = [
      venue("lively", {
        name: "The Loud One",
        area: "Bank",
        cheapestPrice: 7.8,
        amenities: { beerGarden: false, cocktails: true, food: false, liveSports: true, liveMusic: true },
      }),
      venue("quiet", {
        name: "The Snug",
        area: "Bank",
        cheapestPrice: 5.2,
        hasStory: true,
        amenities: { beerGarden: false, cocktails: false, food: true, liveSports: false, liveMusic: false },
      }),
      venue("cheap-far", { area: "Camden", cheapestPrice: 4.9 }),
    ];

    const input = {
      mood: ["quiet" as const],
      groupSize: 4,
      area: "Bank",
      maxPintPrice: 6,
    };
    const first = rankConciergeVenues(candidates, input, { limit: 3 });
    const second = rankConciergeVenues([...candidates].reverse(), input, { limit: 3 });

    expect(first.map((result) => result.venue.id)).toEqual(["quiet", "lively"]);
    expect(second).toEqual(first);
    expect(first[0]?.reasons).toContain("In Bank");
    expect(first[0]?.reasons).toContain("£5.20 is within budget");
  });

  it("returns no venues rather than silently moving the crew to another area", () => {
    const results = rankConciergeVenues(
      [venue("camden", { area: "Camden", searchText: "camden town" })],
      { mood: ["balanced"], groupSize: 4, area: "Bank" },
    );
    expect(results).toEqual([]);
  });

  it("reads a London ask as the whole city, never the City of London borough", () => {
    const results = rankConciergeVenues(
      [
        venue("square-mile", { area: "City of London" }),
        venue("camden", { area: "Camden" }),
      ],
      { mood: [], groupSize: 2, area: "London" },
      { limit: 1 },
    );
    expect(results.map((result) => result.venue.id)).toEqual(["camden"]);
    expect(results[0]?.reasons).not.toContain("In London");
  });

  it("never includes promoted venues in the honest concierge ranking", () => {
    const results = rankConciergeVenues(
      [
        venue("organic", { cheapestPrice: 6 }),
        venue("ad", { cheapestPrice: 1, promoted: true, amenities: { beerGarden: true, cocktails: true, food: true, liveSports: true, liveMusic: true } }),
      ],
      { mood: ["garden"], groupSize: 2 },
    );

    expect(results.map((result) => result.venue.id)).toEqual(["organic"]);
  });

  // C3 — soft, grounded planner weighting: a venue with a real tonight
  // What's-On row matching the requested mood gets a gentle bump, not a hard
  // filter or reorder guarantee on its own.
  describe("tonightEventKindsByVenue (C3 soft weight)", () => {
    it("nudges a tied venue ahead when it has a matching-mood tonight row", () => {
      const candidates = [
        venue("quiet-room", { name: "The Quiet Room" }),
        venue("has-live-music", { name: "The Session" }),
      ];
      const tonightEventKindsByVenue = new Map([["has-live-music", new Set(["music" as const])]]);

      const results = rankConciergeVenues(candidates, { mood: ["lively"], groupSize: 2 }, {
        tonightEventKindsByVenue,
      });

      expect(results[0]?.venue.id).toBe("has-live-music");
      expect(results[0]?.reasons).toContain("Live music tonight");
    });
  });
});
