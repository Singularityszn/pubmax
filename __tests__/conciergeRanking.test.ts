import { describe, expect, it } from "vitest";

import { rankConciergeVenues, type ConciergeVenue } from "@/lib/concierge/rank";
import { buildPalTaste } from "@/lib/palTaste";
import { buildPalTasteFit } from "@/lib/palTasteFit";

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

describe("rankConciergeVenues with the asker's taste", () => {
  const diary = (venueId: string, visitedOn: string, rating: number | null = null) =>
    ({ venueId, venueName: venueId, visitedOn, rating });
  const fitOf = (input: Partial<Parameters<typeof buildPalTasteFit>[1]> & { favouriteDrink?: string }) => {
    const full = { diary: [], drops: [], saved: [], ...input };
    return buildPalTasteFit(buildPalTaste({ ...full, placeOf: () => null }), full) ?? undefined;
  };
  const pubs = [
    venue("a-plain", { cheapestPrice: 5 }),
    venue("b-guinness", { cheapestPrice: 5.4, drinkText: "camden hells; guinness" }),
    venue("c-saved", { cheapestPrice: 5.4 }),
    venue("d-low", { cheapestPrice: 4 }),
  ];
  const intent = { mood: [], groupSize: 2 };

  it("ranks exactly as before without a taste read", () => {
    expect(rankConciergeVenues(pubs, intent, { limit: 4 })).toEqual(rankConciergeVenues(pubs, intent, { limit: 4, taste: undefined }));
    expect(rankConciergeVenues(pubs, intent, { limit: 4 }).map((row) => row.venue.id)).toEqual(["d-low", "a-plain", "b-guinness", "c-saved"]);
  });

  it("leads with a pub that lists their drink or sits on their saved list, and says why", () => {
    const taste = fitOf({ favouriteDrink: "Guinness", saved: [{ venueId: "c-saved", venueName: "C", listType: "want-to-go" }] });
    const ranked = rankConciergeVenues(pubs, intent, { limit: 4, taste });
    expect(ranked.map((row) => row.venue.id)).toEqual(["b-guinness", "c-saved", "d-low", "a-plain"]);
    expect(ranked[0]?.reasons[0]).toBe("Lists Guinness, your favourite");
    expect(ranked[1]?.reasons[0]).toBe("On your saved list");
  });

  it("does not read a drink out of a longer word or another pub's name", () => {
    const taste = fitOf({ favouriteDrink: "Hells" });
    const ranked = rankConciergeVenues([venue("x", { name: "Hells Kitchen", drinkText: "seashells stout" })], intent, { taste });
    expect(ranked[0]?.reasons).not.toContain("Lists Hells, your favourite");
  });

  it("drops a pub they rated low below every other pick, and never past a hard ask", () => {
    const taste = fitOf({ diary: [diary("d-low", "2026-11-01", 5), diary("d-low", "2026-12-01", 1)] });
    expect(rankConciergeVenues(pubs, intent, { limit: 4, taste }).at(-1)?.venue.id).toBe("d-low");
    const inArea = rankConciergeVenues(
      [...pubs.slice(0, 3), venue("d-low", { cheapestPrice: 4, area: "Camden" })],
      { ...intent, area: "Camden" },
      { limit: 4, taste },
    );
    expect(inArea.map((row) => row.venue.id)).toEqual(["d-low"]);
  });

  it("keeps the full taste lean smaller than the area the person asked for", () => {
    const taste = fitOf({
      favouriteDrink: "Guinness",
      diary: [diary("near", "2026-12-01", 5)],
      saved: [{ venueId: "near", venueName: "Near", listType: "want-to-go" }],
    });
    const ranked = rankConciergeVenues(
      [
        venue("near", { area: "Hackney", lat: 51.545, lng: -0.142, drinkText: "guinness" }),
        venue("in", { area: "Camden", lat: 51.539, lng: -0.142 }),
      ],
      { ...intent, area: "Camden" },
      { limit: 2, taste, areaCircle: { lat: 51.539, lng: -0.142, radiusKm: 1.5 } },
    );
    expect(ranked.map((row) => row.venue.id)).toEqual(["in", "near"]);
    expect(ranked[1]?.reasons[0]).toBe("Lists Guinness, your favourite");
  });

  it.each(["Lager", "pint of lager", "Real ale", "a pint", "craft beers", "house red wine"])("does not treat %s as a named drink", (favouriteDrink) => {
    const taste = fitOf({ favouriteDrink, diary: [diary("p1", "2026-12-01")] });
    expect(taste?.drinks).toEqual([]);
    expect(fitOf({ favouriteDrink: "Camden Pale Ale" })?.drinks).toEqual([{ name: "Camden Pale Ale", said: "favourite" }]);
  });

  it("puts a known pub later for someone who mostly tries new pubs", () => {
    const taste = fitOf({ diary: ["p1", "p2", "p3", "d-low"].map((id, index) => diary(id, `2026-12-0${index + 1}`)) });
    expect(taste?.style).toBe("explorer");
    expect(rankConciergeVenues(pubs.slice(0, 1).concat(pubs[3]!), intent, { limit: 2, taste }).map((row) => row.venue.id))
      .toEqual(["a-plain", "d-low"]);
  });
});
