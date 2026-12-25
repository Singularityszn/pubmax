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
import { type CityId } from "@/lib/cities";
import type { ConciergeVenue } from "@/lib/concierge/rank";

const OXFORD_FIND = "Find four pubs in Oxford";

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
});

describe("London places and pubs that carry the word Oxford", () => {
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
    ["Kensington (Olympia)", 51.497879, -0.210379],
    ["Edgware Road (Bakerloo)", 51.520645, -0.17054],
  ] as const)("searches near %s", async (station, lat, lng) => {
    packs.fixtures.london = [venue({ id: "near-station", name: "Nearby Pub", area: "London", lat, lng, cheapestPrice: 5 })];
    const query = `pubs near ${station}`;
    const result = await runAskTool("search_venues", { query }, ctx("london", query));
    expect(result.ok).toBe(true);
    expect(ids(result.cards)).toContain("near-station");
  });
});

describe("Oxford as the chosen city", () => {
  const oxfordIds = OXFORD.map((row) => row.id).sort();

  it("searches the Oxford pack for an Oxford ask", async () => {
    const result = await runAskTool("search_venues", { query: OXFORD_FIND }, ctx("oxford", OXFORD_FIND));
    expect(ids(result.cards).sort()).toEqual(oxfordIds);
  });
});
