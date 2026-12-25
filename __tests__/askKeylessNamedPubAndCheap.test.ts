import { beforeEach, describe, expect, it, vi } from "vitest";

import { type ConciergeVenue } from "@/lib/concierge/rank";
import { matchVenueByNameKeyless, matchVenueNameWithinQuery } from "@/lib/ask/venueResolution";

const state = { venues: [] as ConciergeVenue[] };

vi.mock("@/lib/concierge/venues.server", () => ({
  loadConciergeVenues: vi.fn(async () => state.venues),
}));
vi.mock("@/lib/communityPriceStore", () => ({
  readCommunityPricesWithStatus: vi.fn(async () => ({ prices: [], degraded: false })),
}));

import { runAskTool } from "@/lib/ask/tools";
import type { AskToolContext } from "@/lib/ask/toolContract";

// F13: the keyless Pub Pal could not find a pub named inside a sentence, and a
// "cheap pubs in Soho" plan was drawn from the few pubs whose text said Soho,
// so priced pubs a short walk from Soho Square never entered the pool.

const ctx = (query: string): AskToolContext =>
  ({ cityId: "london", query, now: Date.parse("2026-08-15T20:30:00.000Z"), skipModel: true });

function venue(overrides: Partial<ConciergeVenue> & { id: string; name: string }): ConciergeVenue {
  return {
    area: "Westminster",
    lat: 51.511,
    lng: -0.134,
    cheapestPrice: null,
    priceSource: "Pub menu",
    priceObservedAt: "2026-01-01",
    amenities: { beerGarden: false, cocktails: false, food: false, liveSports: false, liveMusic: false },
    nearWater: false,
    hasStory: false,
    canonical: true,
    ...overrides,
  };
}

beforeEach(() => {
  state.venues = [];
});

describe("search_venues comparable-pint contract", () => {
  it.each(["pubs in Soho under £6", "cheapest pint in Soho"])("refuses unsourced or half-pint evidence and keeps an undated pint for %s", async (query) => {
    const listed = venue({ id: "pint", name: "The Pint", cheapestPrice: 5 });
    const refused = [
      venue({ id: "half", name: "The French House", cheapestPrice: 3.4, anchorLabel: "Half pint house lager" }),
      venue({ id: "unnamed", name: "No Publisher", cheapestPrice: 2.49, priceSource: undefined }),
    ];
    state.venues = [...refused, listed];
    const result = await runAskTool("search_venues", { query }, ctx(query));
    expect(result.ok).toBe(true);
    expect(result.cards.map((card) => [card.venueId, card.price])).toEqual([["pint", 5]]);
    state.venues = [
      venue({ id: "undated", name: "No Day", cheapestPrice: 2.5, priceObservedAt: undefined }),
      venue({ id: "bad-day", name: "Invalid Day", cheapestPrice: 2.6, priceObservedAt: "2026-02-30" }),
      listed,
    ];
    const kept = await runAskTool("search_venues", { query }, ctx(query));
    expect(kept.cards.map((card) => card.venueId).sort()).toEqual(["bad-day", "pint", "undated"]);
    // Discovery returns at most four cards. Check each refused row in a small
    // pool so the result limit cannot conceal ordinary venue visibility.
    for (const pub of refused) {
      state.venues = [listed, pub];
      const discovery = await runAskTool("search_venues", { query: "pubs in Soho" }, ctx("pubs in Soho"));
      expect(discovery.cards.map((card) => card.venueId).sort()).toEqual([pub.id, listed.id].sort());
    }
  });
});

describe("a pub named inside a sentence", () => {
  const blackfriar = venue({ id: "bf", name: "The Blackfriar", area: "City of London", cheapestPrice: 6.5 });
  const other = venue({ id: "bf2", name: "The Black Friar, Blackfriars", area: "City of London" });

  it("prefers the longest name and refuses a tie between two pubs", () => {
    const crown = venue({ id: "c1", name: "The Crown" });
    const crownAnchor = venue({ id: "c2", name: "The Crown and Anchor" });
    expect(matchVenueNameWithinQuery([crown, crownAnchor], "pint at the crown and anchor")?.id).toBe("c2");
    expect(matchVenueNameWithinQuery([crown, venue({ id: "c3", name: "The Crown" })], "pint at the crown")).toBeNull();
  });

  it("matches whole words only and never on a one-word name", () => {
    expect(matchVenueNameWithinQuery([venue({ id: "x", name: "The Bell" })], "a pint at the bellwether")).toBeNull();
    expect(matchVenueNameWithinQuery([venue({ id: "x", name: "The Ox" })], "how much is a pint of ox blood")).toBeNull();
    expect(matchVenueNameWithinQuery([blackfriar], "a quiet pint in Soho")).toBeNull();
    expect(matchVenueNameWithinQuery([blackfriar], "pint at blackfriar tonight")).toBeNull();
  });

  // Real listed pubs whose name is part of, or is, a London place name.
  const placeWordPubs = [
    venue({ id: "venue-p99zi1", name: "The Bridge", area: "Richmond upon Thames", cheapestPrice: 5.55 }),
    venue({ id: "venue-k9vek2", name: "The Kings", area: "Islington", cheapestPrice: 4.4 }),
    venue({ id: "venue-1n6ephn", name: "The Court", area: "Westminster", cheapestPrice: 6.6 }),
    venue({ id: "venue-1u69mia", name: "The Junction", area: "Islington", cheapestPrice: 6.4 }),
    venue({ id: "venue-1dre7k9", name: "The Holland", area: "Kensington and Chelsea", cheapestPrice: 7.5 }),
    venue({ id: "venue-87c76k", name: "The Hill", area: "Lewisham", cheapestPrice: 4.85 }),
    venue({ id: "venue-1ep9lhe", name: "Elephant and Castle", area: "Greenwich", cheapestPrice: null }),
  ];
  const placeQuestions = [
    "How much is a pint near London Bridge",
    "How much is a pint near Kings Cross",
    "How much is a pint in Earls Court",
    "How much is a pint around Clapham Junction",
    "How much is a pint in Holland Park",
    "How much is a pint near Harrow on the Hill",
    "How much is a pint near the Kings Cross station",
    "How much is a pint in the Holland Park area",
    "How much is a pint near the London Bridge end",
    "How much is a pint near the Elephant and Castle",
  ];

  it.each(placeQuestions)("finds no pub in the place name of %s", (question) => {
    expect(matchVenueNameWithinQuery(placeWordPubs, question)).toBeNull();
  });

  // Real listed pubs whose whole name is words any pub may carry.
  const genericNamePubs = [
    venue({ id: "venue-n4uctx", name: "Sports Bar", area: "Brent" }),
    venue({ id: "venue-eh7e72", name: "Tap Room", area: "Haringey" }),
    venue({ id: "venue-1c16fgz", name: "Brewery Tap", area: "Wandsworth" }),
    venue({ id: "venue-1oc32ra", name: "The Old Brewery", area: "Greenwich", cheapestPrice: 5.75 }),
  ];

  it.each([
    ["Sports Bar", "How much is a pint at a sports bar near Soho?"],
    ["Tap Room", "is there a tap room near Camden"],
    ["Brewery Tap", "how much is a pint at a brewery tap"],
    ["The Old Brewery", "pint at the old brewery tonight"],
  ])("finds no %s pub in %s", (name, question) => {
    const pub = genericNamePubs.find((candidate) => candidate.name === name)!;
    expect(matchVenueNameWithinQuery([pub], question)).toBeNull();
  });

  it("stays out of the bare-name matcher, so an unlisted name never lands on a shorter pub", () => {
    const crown = venue({ id: "c1", name: "The Crown" });
    expect(matchVenueByNameKeyless([blackfriar], "The Blackfriar")?.id).toBe("bf");
    expect(matchVenueByNameKeyless([blackfriar], "How much is a pint at The Blackfriar?")).toBeNull();
    expect(matchVenueByNameKeyless([crown], "The Crown & Sceptre")).toBeNull();
  });

  it("answers the listed price through the venue_prices tool", async () => {
    state.venues = [other, blackfriar];
    const result = await runAskTool("venue_prices", {}, ctx("How much is a pint at The Blackfriar?"));
    expect(result.ok).toBe(true);
    expect(result.answerHint).toContain("The Blackfriar");
    expect(result.answerHint).toContain("6.50");
    expect(result.cards.map((card) => card.price)).toContain(6.5);
  });
});

describe("a cheap plan in a named area", () => {
  it("draws from priced pubs inside the area, not only pubs whose text says Soho", async () => {
    state.venues = [
      venue({ id: "t1", name: "Comptons of Soho", searchText: "comptons of soho old compton street" }),
      venue({ id: "t2", name: "The Clachan", searchText: "the clachan soho kingly street" }),
      venue({ id: "t3", name: "The Ship Soho", searchText: "the ship soho wardour" }),
      venue({ id: "p1", name: "The Queen’s Head", cheapestPrice: 5.2, lat: 51.5111, lng: -0.1341 }),
      venue({ id: "p2", name: "The Coach & Horses", cheapestPrice: 5.7, lat: 51.514, lng: -0.131 }),
      venue({ id: "p3", name: "The Lemon Tree", cheapestPrice: 5.75, lat: 51.508, lng: -0.139 }),
      venue({ id: "far", name: "The Far Pub", cheapestPrice: 3, lat: 51.462, lng: -0.138 }),
    ];
    const result = await runAskTool("propose_plan", {}, ctx("Plan me 3 cheap pubs in Soho for four people"));
    expect(result.ok).toBe(true);
    expect(result.cards.map((card) => card.venueId).sort()).toEqual(["p1", "p2", "p3"]);
    expect(result.cards.every((card) => typeof card.price === "number" && card.price <= 6)).toBe(true);
  });
});

describe("Camden means Camden Town", () => {
  const camdenTown = venue({ id: "camden-town", name: "Lock Tavern", area: "Camden", lat: 51.5392, lng: -0.1426, cheapestPrice: 4.8 });
  const kentishRoad = venue({ id: "kentish-road", name: "Kentish Arms", area: "Camden", lat: 51.5435, lng: -0.1405, cheapestPrice: 5.2 });
  const bloomsbury = venue({ id: "bloomsbury", name: "Museum Tavern", area: "Camden", lat: 51.5194, lng: -0.127, cheapestPrice: 4 });
  const belsize = venue({ id: "belsize", name: "Belsize Tavern", area: "Camden", lat: 51.5503, lng: -0.1645, cheapestPrice: 4.2 });
  const passage = venue({ id: "passage", name: "Passage Arms", area: "Islington", lat: 51.5357, lng: -0.1036, cheapestPrice: 5, searchText: "Camden Passage Islington" });
  beforeEach(() => {
    state.venues = [camdenTown, kentishRoad, bloomsbury, belsize, passage];
  });

  it("ranks the cheapest pint in Camden round Camden Town", async () => {
    state.venues.push(venue({ id: "chalk-farm", name: "Chalk Farm Arms", area: "Camden", lat: 51.5442, lng: -0.1488, cheapestPrice: 5.6 }));
    const result = await runAskTool("cheapest_pint_near", { area: "Camden" }, ctx("Cheapest pint in Camden"));
    expect(result.cards.map((card) => card.venueId)).not.toContain("bloomsbury");
    expect(result.cards[0]?.venueId).toBe("camden-town");
  });
});
