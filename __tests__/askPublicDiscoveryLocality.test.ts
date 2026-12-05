import { beforeEach, describe, expect, it, vi } from "vitest";

// Pal discovery and crawl drafts for an ask that names another known city.
// Only the venue pack is fixed; every expected id comes from a fixture's own
// identity or a city's recorded box, never from the ranking under test.

const packs = vi.hoisted(() => ({ fixtures: {} as Partial<Record<string, ConciergeVenue[]>> }));
vi.mock("@/lib/concierge/venues.server", () => ({
  loadConciergeVenues: vi.fn(async (cityId: CityId) => packs.fixtures[cityId] ?? []),
}));
vi.mock("@/lib/publicPricePresence.server", () => ({
  readPublicPricePresence: async (ids: string[]) => Object.fromEntries(ids.map((id) => [id, "absent"])),
}));
vi.mock("@/lib/communityPriceStore", () => ({
  readCommunityPricesWithStatus: vi.fn(async () => ({ prices: [], degraded: false })),
}));

import { venue } from "@/__tests__/helpers/conciergeVenue";
import type { AskToolContext } from "@/lib/ask/toolContract";
import { runAskTool } from "@/lib/ask/tools";
import { CITIES, pointInCityBounds, type CityId } from "@/lib/cities";
import type { ConciergeVenue } from "@/lib/concierge/rank";

const OXFORD_FIND = "Find four pubs in Oxford";
const OXFORD_CRAWL = "Plan a pub crawl in Oxford";
const LIMITATION = "I'm only searching London pubs here, so I can't answer for Oxford. Switch the city to Oxford to search there.";

// One London pub on Oxford Street and one named after the city. Neither lies in Oxford.
const LONDON = [
  venue({ id: "venue-1x76bur", name: "The Flying Horse", area: "Westminster", lat: 51.5163, lng: -0.1338, cheapestPrice: null, searchText: "the flying horse 6 oxford street, w1d 1an westminster" }),
  venue({ id: "venue-t20n94", name: "The Oxford Arms", area: "Camden", lat: 51.5398, lng: -0.1426, cheapestPrice: 5.57, searchText: "the oxford arms 265 camden high street, nw1 7bu camden" }),
  venue({ id: "venue-e1srzr", name: "Shakespeares Head (Soho)", area: "Westminster", lat: 51.5137, lng: -0.139559, cheapestPrice: 6.25, searchText: "shakespeares head (soho) 29 great malborough street, w1f 7hz westminster" }),
  venue({ id: "venue-phqazo", name: "The Coach & Horses", area: "Westminster", lat: 51.5131, lng: -0.1316, cheapestPrice: 5.7, searchText: "the coach & horses 29 greek street, w1d 5dh westminster" }),
  venue({ id: "venue-xm0ya3", name: "Masons Arms (Mayfair)", area: "Westminster", lat: 51.5124, lng: -0.1432, cheapestPrice: 6, searchText: "masons arms (mayfair) 38 maddox street, w1s 1pq westminster" }),
];

const OXFORD = [
  venue({ id: "venue-ox-eagle", name: "The Eagle and Child", area: "Oxford", lat: 51.7579, lng: -1.2603, cheapestPrice: 4.9, searchText: "the eagle and child 49 st giles, ox1 3lu oxford" }),
  venue({ id: "venue-ox-turf", name: "The Turf Tavern", area: "Oxford", lat: 51.7546, lng: -1.2526, cheapestPrice: 5.2, searchText: "the turf tavern st helens passage, ox1 3su oxford" }),
  venue({ id: "venue-ox-bear", name: "The Bear Inn", area: "Oxford", lat: 51.7513, lng: -1.2567, cheapestPrice: 5.5, searchText: "the bear inn 6 alfred street, ox1 4eh oxford" }),
];

const ctx = (cityId: CityId, query: string): AskToolContext => ({ cityId, query, skipModel: true });
const ids = (cards: readonly { venueId: string }[]) => cards.map((card) => card.venueId);

beforeEach(() => {
  packs.fixtures = { london: LONDON, oxford: OXFORD };
});

describe("an ask that names another known city", () => {
  it.each(["Oxford pubs", "Oxford Pubs", "pubs in Oxford tonight", "pubs in Oxford Tonight", "cheap pints in Bristol tonight"])("limits both tools for %s", async (query) => {
    for (const tool of ["search_venues", "propose_plan"] as const) {
      const result = await runAskTool(tool, { query }, ctx("london", query));
      expect(result.cards).toEqual([]);
      expect(result.proposals).toEqual([]);
      expect(result.answerHint).toContain(`can't answer for ${query.includes("Bristol") ? "Bristol" : "Oxford"}`);
    }
  });
  it("holds the collisions: London pubs whose own text says Oxford, none in Oxford's box", () => {
    expect(LONDON.filter((row) => `${row.name} ${row.searchText ?? ""}`.toLowerCase().includes("oxford")).map((row) => row.id))
      .toEqual(["venue-1x76bur", "venue-t20n94"]);
    expect(LONDON.some((row) => pointInCityBounds(row.lat, row.lng, CITIES.oxford))).toBe(false);
  });

  it("search_venues says it only searches London and returns no London pub", async () => {
    const result = await runAskTool("search_venues", { query: OXFORD_FIND }, ctx("london", OXFORD_FIND));
    expect(result).toMatchObject({ cards: [], proposals: [], answerHint: LIMITATION });
  });

  it("propose_plan says it only searches London and drafts no London stop", async () => {
    const result = await runAskTool("propose_plan", { query: OXFORD_CRAWL }, ctx("london", OXFORD_CRAWL));
    expect(result).toMatchObject({ cards: [], proposals: [], answerHint: LIMITATION });
  });

  it.each([
    ["search_venues", "pubs"],
    ["propose_plan", "a pub crawl"],
  ] as const)("guards the original request for %s", async (tool, query) => {
    const result = await runAskTool(tool, { query }, ctx("london", OXFORD_FIND));
    expect(result).toMatchObject({ cards: [], proposals: [], answerHint: LIMITATION });
  });

  it.each(["pubs near Oxford station", "pubs near Oxford park and ride"])("limits %s for both tools", async (query) => {
    for (const tool of ["search_venues", "propose_plan"] as const) {
      const result = await runAskTool(tool, { query }, ctx("london", query));
      expect(result).toMatchObject({ cards: [], proposals: [], answerHint: LIMITATION });
    }
  });

  it("offers the switch only when the named city is enabled", async () => {
    const enabled = CITIES.oxford.enabled;
    try {
      CITIES.oxford.enabled = false;
      const result = await runAskTool("search_venues", { query: OXFORD_FIND }, ctx("london", OXFORD_FIND));
      expect(result.answerHint).toBe("I'm only searching London pubs here, so I can't answer for Oxford.");
    } finally {
      CITIES.oxford.enabled = enabled;
    }
  });
});

describe("London places and pubs that carry the word Oxford", () => {
  it.each([
    "Plan a pub crawl in London for Manchester United fans",
    "pubs showing the Leeds game in Soho",
  ])("does not treat a team mention as a destination: %s", async (query) => {
    for (const tool of ["search_venues", "propose_plan"] as const) {
      const result = await runAskTool(tool, { query }, ctx("london", query));
      expect(result.answerHint).not.toContain("can't answer for");
    }
  });
  it.each([
    "pubs in Soho, not in Oxford",
    "Plan a pub crawl in London, not in Bristol",
    "pubs in Soho except Oxford",
    "a crawl in Soho, avoid Bristol",
    "pubs outside of Oxford, in Soho",
  ])("does not refuse a city the ask rules out: %s", async (query) => {
    for (const tool of ["search_venues", "propose_plan"] as const) {
      const result = await runAskTool(tool, { query }, ctx("london", query));
      expect(result.answerHint, tool).not.toContain("can't answer for");
    }
  });
  it.each([
    ["pubs in Oxford, not in Soho", "Oxford"],
    ["Plan a pub crawl in Bristol, not in London", "Bristol"],
  ])("still refuses the city the ask names when it rules out another place: %s", async (query, city) => {
    for (const tool of ["search_venues", "propose_plan"] as const) {
      const result = await runAskTool(tool, { query }, ctx("london", query));
      expect(result, tool).toMatchObject({ cards: [], proposals: [] });
      expect(result.answerHint, tool).toContain(`can't answer for ${city}.`);
    }
  });
  it.each([
    ["propose_plan", "crawl around Bath Street"],
    ["search_venues", "pubs on Manchester Road"],
    ["search_venues", "pubs near Oxford Circus"],
    ["search_venues", "pubs near Liverpool Street"],
    ["search_venues", "pubs near Liverpool Street station"],
    ["search_venues", "pubs in Cambridge Heath"],
  ] as const)("does not reject the London place in %s: %s", async (tool, query) => {
    const result = await runAskTool(tool, { query }, ctx("london", query));
    expect(result.answerHint).not.toContain("can't answer for");
  });
  it.each(["search_venues", "propose_plan"] as const)("accepts multiple London places for %s", async (tool) => {
    for (const query of ["pubs near Liverpool Street and Cambridge Heath", "pubs near Liverpool Street and near Cambridge Heath"]) {
      const result = await runAskTool(tool, { query }, ctx("london", query));
      expect(result.answerHint).not.toContain("can't answer for");
    }
  });

  it.each([
    ["Kensington (Olympia)", 51.497879, -0.210379],
    ["Edgware Road (Bakerloo)", 51.520645, -0.17054],
  ] as const)("searches near %s", async (station, lat, lng) => {
    packs.fixtures.london = [venue({ id: "near-station", name: "Nearby Pub", area: "London", lat, lng, cheapestPrice: 5 })];
    const query = `pubs near ${station}`;
    const result = await runAskTool("search_venues", { query }, ctx("london", query));
    expect(result.ok).toBe(true);
    expect(ids(result.cards)).toContain("near-station");
  });

  it("still finds a London pub on Oxford Street", async () => {
    const query = "Find four pubs near Oxford Street";
    const result = await runAskTool("search_venues", { query }, ctx("london", query));
    expect(ids(result.cards)).toContain("venue-1x76bur");
    expect(result.answerHint).not.toContain("can't answer for");
  });

  it("still finds The Oxford Arms when the ask names the pub", async () => {
    const query = "Find pubs near The Oxford Arms";
    const result = await runAskTool("search_venues", { query }, ctx("london", query));
    expect(ids(result.cards)).toContain("venue-t20n94");
    expect(result.answerHint).not.toContain("can't answer for");
  });
});

describe("Oxford as the chosen city", () => {
  const oxfordIds = OXFORD.map((row) => row.id).sort();

  it("searches the Oxford pack for an Oxford ask", async () => {
    const result = await runAskTool("search_venues", { query: OXFORD_FIND }, ctx("oxford", OXFORD_FIND));
    expect(ids(result.cards).sort()).toEqual(oxfordIds);
  });

  it("drafts an Oxford crawl from the Oxford pack", async () => {
    const result = await runAskTool("propose_plan", { query: OXFORD_CRAWL }, ctx("oxford", OXFORD_CRAWL));
    expect(ids(result.cards).sort()).toEqual(oxfordIds);
  });
});
