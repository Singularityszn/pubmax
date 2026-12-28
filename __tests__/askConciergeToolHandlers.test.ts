import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { CAMDEN_TOWN, venue } from "@/__tests__/helpers/conciergeVenue";
import type { ConciergeVenue } from "@/lib/concierge/rank";
import type { CommunityPrice } from "@/lib/communityPrice";
import type { WhatsOnRow } from "@/lib/whatsOn";
import type { Venue, VenuePrice } from "@/lib/venues";
import type { VenueFeatureObservation, VenueFeatureSource } from "@/lib/venueFeatureEvidence";
const state = {
  venues: [] as ConciergeVenue[],
  pricedVenues: [] as Venue[],
  prices: { prices: [] as CommunityPrice[], degraded: false },
  whatsOn: { rows: [] as WhatsOnRow[], kindObservedAt: {} },
  whatsOnThrows: false,
  whatsOnReadStatus: "ready" as "ready" | "degraded",
  pricedVenuesThrows: false,
  amenityRows: [] as unknown[],
  amenityThrows: false,
  chainPages: { version: 1, pages: [], quotes: [], readers: {}, quoteReaders: [] } as unknown,
};

vi.mock("@/lib/concierge/venues.server", () => ({
  loadConciergeVenues: vi.fn(async () => state.venues),
}));

vi.mock("@/lib/venuePriceIndex", async (importOriginal) => ({
  ...await importOriginal<typeof import("@/lib/venuePriceIndex")>(),
  getPricedVenues: vi.fn(async () => {
    if (state.pricedVenuesThrows) throw new Error("down");
    return state.pricedVenues;
  }),
}));

vi.mock("@/data/amenities/london_pub_website_evidence.json", () => ({
  default: {
    version: 1,
    get rows() {
      if (state.amenityThrows) throw new Error("unreadable");
      return state.amenityRows;
    },
  },
}));

vi.mock("@/data/amenities/london_pub_website_chain_pages.json", () => ({
  get default() {
    return state.chainPages;
  },
}));

vi.mock("@/lib/publicPricePresence.server", () => ({
  readPublicPricePresence: async (ids: string[]) => Object.fromEntries(ids.map((id) => [id, "absent"])),
}));

vi.mock("@/lib/communityPriceStore", () => ({
  readCommunityPricesWithStatus: vi.fn(async () => state.prices),
}));

vi.mock("@/lib/whatsOnStore", async () => {
  const { filterTonight } = await import("@/lib/whatsOn");
  return {
    loadWhatsOn: vi.fn(async (params: { window?: "tonight" }, deps: { now?: number } = {}) => {
      if (state.whatsOnThrows) throw new Error("down");
      const now = deps.now ?? Date.now();
      return {
        ...state.whatsOn,
        readStatus: state.whatsOnReadStatus,
        rows: params.window === "tonight" ? filterTonight(state.whatsOn.rows, now) : state.whatsOn.rows,
      };
    }),
  };
});

import { CHEAPEST_NEAR_NO_ANCHOR, VENUE_DRINKS_NO_VENUE } from "@/lib/ask/conciergeTools";
import { refineRoutedAskQuery, routeAskDeterministically } from "@/lib/ask/router";
import { runAskTool } from "@/lib/ask/tools";
import type { AskToolContext } from "@/lib/ask/toolContract";
import { defined } from "@/__tests__/helpers/defined";
import stationData from "@/data/tfl_station_zones.json";
import { resolvePalLocality } from "@/lib/palLocality";

const NOW = Date.parse("2026-08-15T20:30:00.000Z");

// The zone index is read once per process, and its medians count only current
// listed prices (lib/priceTier.ts), so the whole suite reads at its own clock.
beforeAll(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterAll(() => {
  vi.useRealTimers();
});

function ctx(overrides: Partial<AskToolContext> = {}): AskToolContext {
  return { cityId: "london", query: "", now: NOW, skipModel: true, ...overrides };
}

function price(overrides: Partial<CommunityPrice> = {}): CommunityPrice {
  return {
    venueId: "v1",
    drinkCategory: "beer",
    priceGbp: 5.4,
    submittedAt: NOW - 86_400_000,
    source: "community",
    corroborations: 2,
    ...overrides,
  } as CommunityPrice;
}

beforeEach(() => {
  state.venues = [];
  state.pricedVenues = [];
  state.pricedVenuesThrows = false;
  state.amenityRows = [];
  state.amenityThrows = false;
  state.chainPages = { version: 1, pages: [], quotes: [], readers: {}, quoteReaders: [] };
  state.prices = { prices: [], degraded: false };
  state.whatsOn = { rows: [], kindObservedAt: {} };
  state.whatsOnThrows = false;
  state.whatsOnReadStatus = "ready";
});

describe("place-based pub search", () => {

  it.each(["Not near Bank, find pubs near Richmond", "Never near Bank, find pubs near Richmond", "Not too close to Bank, find pubs near Richmond", "Never very near Bank, find pubs near Richmond"])
    ("continues to a positive occurrence after an excluded place: %s", async (query) => {
      state.venues = [
        venue({ id: "bank", name: "Bank Pub", area: "City of London", lat: 51.5136, lng: -0.089 }),
        venue({ id: "richmond", name: "Richmond Pub", area: "Richmond upon Thames", lat: 51.463, lng: -0.301 }),
      ];
      const result = await runAskTool("search_venues", { query }, ctx({ query }));
      expect(result.cards.map((card) => card.venueId)).toEqual(["richmond"]);
      expect(resolvePalLocality(query, null)).toMatchObject({ area: null, label: "Richmond", grounded: true });
    });

  it.each(["Westminster", "Bexley", "Greenwich", "Hillingdon", "Hounslow", "Lewisham", "Redbridge", "Southwark", "Sutton"])
    ("preserves borough eligibility in %s and uses distance near its station", async (borough) => {
      const station = defined(stationData.stations.find((row) => row.name === borough));
      state.venues = [
        venue({ id: "station", name: "Station Pub", area: borough, lat: station.lat, lng: station.lng }),
        venue({ id: "borough", name: "Borough Pub", area: borough, lat: station.lat + 0.04, lng: station.lng }),
      ];
      for (const query of [`Pubs in ${borough}`, `Pubs in ${borough} around Christmas`]) {
        const result = await runAskTool("search_venues", { query }, ctx({ query }));
        expect(result.cards.map((card) => card.venueId)).toContain("borough");
        expect(result.data).toMatchObject({ venues: expect.arrayContaining([expect.objectContaining({ id: "borough" })]) });
        expect(resolvePalLocality(query, null).area).toEqual({ kind: "borough", name: borough });
        const prior = [query];
        for (const followUp of ["cheap", "somewhere quiet", "in the same area", "Same area, under £6 a pint"]) {
          const refined = refineRoutedAskQuery(followUp, prior.at(-1), prior);
          const followUpResult = await runAskTool("search_venues", { query: refined }, ctx({ query: refined }));
          expect(followUpResult.cards.map((card) => card.venueId)).toContain("borough");
          expect(resolvePalLocality(refined, null).area).toEqual({ kind: "borough", name: borough });
          prior.push(followUp);
        }
      }
      for (const query of [`Pubs near ${borough}`, `Pubs around ${borough}`, `Pubs close to ${borough}`, `Pubs in ${borough} tube station`, `Pubs in ${borough} near ${borough} station`, `Pubs at ${borough} close to ${borough} station`]) {
        const result = await runAskTool("search_venues", { query }, ctx({ query }));
        expect(result.cards.map((card) => card.venueId)).toEqual(["station"]);
        expect(resolvePalLocality(query, null)).toMatchObject({ area: null, label: borough, grounded: true });
        const prior = [query];
        for (const followUp of ["cheap", "somewhere quiet", "in the same area", "Same area, under £6 a pint", "Same area, under £5 a pint"]) {
          const refined = refineRoutedAskQuery(followUp, prior.at(-1), prior);
          const followUpResult = await runAskTool("search_venues", { query: refined }, ctx({ query: refined }));
          expect(followUpResult.cards.map((card) => card.venueId)).toEqual(["station"]);
          expect(resolvePalLocality(refined, null)).toMatchObject({ area: null, label: borough, grounded: true });
          prior.push(followUp);
        }
      }
    });

  it("carries a round through a headcount reply and keeps a tighter pint limit", async () => {
    const { refineRoutedAskQuery } = await import("@/lib/ask/router");
    const prior = "Quiet pub near Camden, a round for £20 and pints under £4";
    state.venues = [
      venue({ id: "fits", name: "Fits", ...CAMDEN_TOWN, cheapestPrice: 3.99 }),
      venue({ id: "over", name: "Over", ...CAMDEN_TOWN, cheapestPrice: 4.50 }),
    ];
    for (const reply of ["Four of us", "4"]) {
      const query = refineRoutedAskQuery(reply, prior);
      const result = await runAskTool("search_venues", {}, ctx({ query }));
      expect(result.cards.map((c) => c.venueId)).toEqual(["fits"]);
      expect(result.cards[0]?.note).toContain("4 pints £15.96");
    }
    expect(refineRoutedAskQuery("Pubs near Bank", prior)).not.toContain("£20");
  });

  it("prices one listed pint each for the whole round and keeps conversation a preference", async () => {
    const soho = { area: "Soho", lat: 51.5136, lng: -0.136 };
    state.venues = [
      venue({ ...soho, id: "over", name: "Over", cheapestPrice: 5.01 }),
      venue({ ...soho, id: "unknown", name: "Unknown", cheapestPrice: null }),
      venue({ ...soho, id: "half", name: "Half", cheapestPrice: 3, measure: "half" }),
      venue({ ...soho, id: "fits", name: "Fits", cheapestPrice: 5 }),
    ];
    const query = "Find somewhere near Soho where four of us can get a round for £20 and actually hear each other.";
    const result = await runAskTool("search_venues", {}, ctx({ query }));
    expect(result.cards.map((card) => card.venueId)).toEqual(["fits"]);
    expect(result.cards[0]?.note).toContain("4 pints £20.00");
    expect(result.cards[0]?.note).toContain("Quietness not checked");
    expect(result.cards[0]?.price).toBe(5);
    expect(result.priceEvidence?.map((item) => item.priceGbp)).toEqual([5]);
  });

  it("never quotes a default pair or substitutes a cheap pint for a specific order", async () => {
    state.venues = [venue({ id: "pub", name: "Pub", ...CAMDEN_TOWN })];
    for (const [query, hint] of [
      ["A round for 20 quid near Camden", "How many people"],
      ["A £20 round of cocktails for four in Camden", "compare your order"],
    ] as const) {
      const result = await runAskTool("search_venues", {}, ctx({ query }));
      expect(result.cards).toEqual([]);
      expect(result.answerHint).toContain(hint);
    }
  });

  it("ranks Bank results by distance and excludes a distant pub with Bank in its name", async () => {
    state.venues = [
      venue({ id: "far", name: "Old Bank", area: "Sutton", lat: 51.36, lng: -0.19 }),
      venue({ id: "paid", name: "Promoted", promoted: true, area: "City of London", lat: 51.5134, lng: -0.089 }),
      venue({ id: "near", name: "Nearby", area: "City of London", lat: 51.5136, lng: -0.089 }),
      venue({ id: "further", name: "Further", area: "City of London", lat: 51.518, lng: -0.089 }),
    ];
    const query = "Find a quiet pub near Bank for three people";
    const result = await runAskTool("search_venues", { query }, ctx({ query }));
    expect(result.cards.map((card) => card.venueId)).toEqual(["near", "further"]);
  });
});

describe("original-question tool authority", () => {

  it("returns a dated quiz listing in the asked area and leaves other areas out", async () => {
    const quiz = (id: string, placeName: string): WhatsOnRow => ({
      id,
      placeName,
      kind: "quiz",
      title: "Quiz night",
      startsAt: "2026-08-15T19:30:00.000Z",
      endsAt: "2026-08-15T21:30:00.000Z",
      source: { label: "Venue site", url: `https://example.com/${id}` },
      observedAt: "2026-08-14T09:00:00.000Z",
      confidence: "listed",
    });
    state.whatsOn = { rows: [quiz("soho", "The Toucan, Soho"), quiz("camden", "The Lock, Camden")], kindObservedAt: {} };
    const query = "Pub quiz tonight in Soho";
    const result = await runAskTool("whats_on", { query }, ctx({ query }));
    expect(result.ok).toBe(true);
    expect(result.cards.map((card) => [card.title, card.place, card.provenance?.url])).toEqual([
      ["Quiz night", "The Toucan, Soho", "https://example.com/soho"],
    ]);
    expect(result.data).toMatchObject({ kind: "quiz", area: "Soho", listings: [{ startsAt: "2026-08-15T19:30:00.000Z" }] });
  });
});

describe("search_venues hard requirements", () => {
  type Proof = { requirement: string; source: string | null; observedAt: string | null };
  type SearchData = {
    intent: { area?: string };
    requirements: string[];
    coverageGaps: string[];
    found: number;
    outdoorSeatingOnly: boolean;
    venues: { id: string; evidence?: Proof[] }[];
    unverified: { id: string; requirements: string[] }[];
  };
  const observed = (source: VenueFeatureSource, observedAt: string): VenueFeatureObservation => [true, source, observedAt];
  const search = (query: string, limit = 4) => runAskTool("search_venues", { query, limit }, ctx({ query }));
  const searchData = (result: Awaited<ReturnType<typeof search>>) => result.data as SearchData;
  const noAmenities = { beerGarden: false, cocktails: false, food: false, liveSports: false, liveMusic: false };
  const pricedDrinks = (id: string, ...rows: Partial<VenuePrice>[]) => ({
    id,
    prices: rows.map((row) => ({
      price_gbp: 5,
      pub_url: `https://www.pint-prices.com/pub/${id}`,
      scraped_at_values: "2026-08-01T12:00:00+00:00",
      ...row,
    })),
  }) as Venue;
  const garden = venue({ id: "garden", name: "The Garden Pub", area: "Soho", amenities: { ...noAmenities, beerGarden: true }, features: { garden: observed("OpenStreetMap", "2026-07-05") } });
  const pavement = venue({ id: "pavement", name: "The Pavement", area: "Soho", cheapestPrice: 4, amenities: { ...noAmenities, beerGarden: true }, features: { outdoorSeating: observed("Google Places", "2026-07-01") } });
  const flagOnly = venue({ id: "flag", name: "The Flag", area: "Soho", cheapestPrice: 3, amenities: { ...noAmenities, beerGarden: true } });
  const quizRow = (venueId: string, overrides: Partial<WhatsOnRow> = {}): WhatsOnRow => ({
    id: `quiz-${venueId}`,
    venueId,
    placeName: venueId,
    kind: "quiz",
    title: "Quiz night",
    startsAt: "2026-08-15T19:30:00.000Z",
    source: { label: "Venue site", url: `https://example.com/${venueId}` },
    observedAt: "2026-08-14T09:00:00.000Z",
    confidence: "listed",
    ...overrides,
  });

  const withoutWetherspoons = [
    "a beer garden in Hackney. No Wetherspoons",
    "a beer garden in Hackney, not a Wetherspoon",
  ];

  it.each(withoutWetherspoons)("never offers a Wetherspoon for an excluded-chain garden ask: %s", async (query) => {
    state.venues = [
      { ...garden, id: "independent", name: "The Independent", area: "Hackney" },
      {
        ...garden,
        id: "spoons",
        name: "The Rochester Castle",
        sourceName: "The Rochester Castle - JD Wetherspoon",
        area: "Hackney",
      },
    ];

    const result = await search(query);

    expect(result.cards.map((card) => card.venueId)).not.toContain("spoons");
    expect(result.proposals.flatMap((proposal) => proposal.kind === "open_venue" ? [proposal.venueId] : [])).not.toContain("spoons");
    expect(searchData(result).venues.map((row) => row.id)).not.toContain("spoons");
    expect(searchData(result).requirements).toEqual(["garden", "not:wetherspoon"]);
    expect(searchData(result)).toMatchObject({ coverageGaps: ["not:wetherspoon"], found: 0, unverified: [] });
    expect(result.answerHint).toContain("I can't check that a pub is outside Wetherspoon");
  });

  it("keeps pavement seating and undated flags out of a beer garden ask, and counts how many qualify", async () => {
    state.venues = [garden, pavement, flagOnly];
    const result = await search("Three pubs in Soho with a beer garden", 3);
    expect(result.cards.map((card) => card.venueId)).toEqual(["garden"]);
    expect(searchData(result)).toMatchObject({
      requirements: ["garden"],
      found: 1,
      outdoorSeatingOnly: true,
      venues: [{ id: "garden", evidence: [{ requirement: "garden", source: "OpenStreetMap", observedAt: "2026-07-05" }] }],
    });
    state.venues = [garden, flagOnly];
    expect(searchData(await search("Three pubs in Soho with a beer garden", 3))).toMatchObject({ found: 1, outdoorSeatingOnly: false });
  });

  it("refuses feature evidence that is dated after now or comes from a source the map does not accept", async () => {
    state.venues = [
      garden,
      venue({ id: "future", name: "The Future", area: "Soho", cheapestPrice: 3, features: { garden: observed("OpenStreetMap", "2026-09-01") } }),
      venue({ id: "places-garden", name: "The Places Garden", area: "Soho", cheapestPrice: 3, features: { garden: observed("Google Places", "2026-07-01") } }),
      venue({ id: "places-dogs", name: "The Places Dogs", area: "Soho", cheapestPrice: 3, features: { dogsWelcome: observed("Google Places", "2026-07-01") } }),
      venue({ id: "site-dogs", name: "The Site Dogs", area: "Soho", cheapestPrice: 4, features: { dogsWelcome: observed("Pub website", "2026-07-01") } }),
    ];
    expect((await search("Pubs in Soho with a beer garden")).cards.map((card) => card.venueId)).toEqual(["garden"]);
    expect((await search("Dog friendly pubs in Soho")).cards.map((card) => card.venueId)).toEqual(["site-dogs"]);
  });

  it("lets dated outdoor seating answer a sit-outside ask and proves it as seating, not a garden", async () => {
    state.venues = [garden, pavement, flagOnly];
    const result = await search("Pubs in Soho where we can sit outside");
    expect(result.cards.map((card) => card.venueId).sort()).toEqual(["garden", "pavement"]);
    const pavementProof = searchData(result).venues.find((row) => row.id === "pavement")?.evidence;
    expect(pavementProof).toEqual([{ requirement: "outdoor-seating", source: "Google Places", observedAt: "2026-07-01" }]);
  });

  it("matches a named drink only on a sourced, dated price row for that pub", async () => {
    state.venues = [
      venue({ id: "guinness", name: "The Harp", area: "Soho", drinkText: "guinness ; peroni" }),
      venue({ id: "tagged", name: "The Tagged Harp", area: "Soho", cheapestPrice: 2, drinkText: "guinness" }),
      venue({ id: "future", name: "The Future Harp", area: "Soho", cheapestPrice: 2.2, drinkText: "guinness" }),
      venue({ id: "lager", name: "The Lager House", area: "Soho", cheapestPrice: 3, drinkText: "peroni ; madri" }),
      venue({ id: "unknown", name: "The Unknown", area: "Soho", cheapestPrice: 2.5 }),
    ];
    state.pricedVenues = [
      pricedDrinks("guinness", { pint_name: "Guinness" }, { pint_name: "Peroni" }),
      pricedDrinks("tagged", { pint_name: "Guinness", pub_url: "", scraped_at_values: "" }),
      pricedDrinks("future", { pint_name: "Guinness", scraped_at_values: "2026-09-01T12:00:00+00:00" }),
      pricedDrinks("lager", { pint_name: "Peroni" }),
    ];
    const guinness = await search("Show me 2 pubs in Soho that serve Guinness", 2);
    expect(guinness.cards.map((card) => card.venueId)).toEqual(["guinness"]);
    expect(searchData(guinness)).toMatchObject({
      requirements: ["drink:Guinness"],
      coverageGaps: [],
      found: 1,
      venues: [{ id: "guinness", evidence: [{ requirement: "drink:Guinness", source: "Pint Prices", observedAt: "2026-08-01T12:00:00.000Z" }] }],
    });
    expect(searchData(guinness).unverified.map((row) => row.id).sort()).toEqual(["future", "tagged"]);
    const stout = await search("Pubs in Soho with a stout");
    expect(stout.cards.map((card) => card.venueId)).toEqual(["guinness"]);
  });

  it.each([
    "Guinness 0.0",
    "Guinness 0%",
    "alcohol-free Guinness",
    "Guinness AF",
    "non-alcoholic Guinness",
    "low alcohol Guinness",
  ])("requires the brand and strength on the same drink record for %s", async (drink) => {
    state.venues = [
      venue({ id: "ordinary", name: "The Ordinary Stout", area: "Soho", drinkText: "Guinness", cheapestPrice: 3 }),
      venue({ id: "split", name: "The Separate Drinks", area: "Soho", drinkText: "Guinness ; Lucky Saint", cheapestPrice: 4 }),
      venue({ id: "matched", name: "The Zero Stout", area: "Soho", drinkText: "Guinness 0.0" }),
    ];
    state.pricedVenues = [
      pricedDrinks("ordinary", { pint_name: "Guinness" }),
      pricedDrinks("split", { pint_name: "Guinness" }, { pint_name: "Lucky Saint" }),
      pricedDrinks("matched", { pint_name: "Guinness 0.0" }),
    ];

    const result = await search(`Show me pubs serving ${drink} in Soho`);

    expect(result.cards.map((card) => card.venueId)).toEqual(["matched"]);
    expect(searchData(result)).toMatchObject({
      found: 1,
      coverageGaps: [],
      venues: [{ id: "matched", evidence: [{ source: "Pint Prices", observedAt: "2026-08-01T12:00:00.000Z" }] }],
    });
  });

  it("names the gap instead of matching drinks when the price rows cannot be read", async () => {
    state.venues = [venue({ id: "guinness", name: "The Harp", area: "Soho", drinkText: "guinness" })];
    state.pricedVenuesThrows = true;
    const result = await search("Pubs in Soho that serve Guinness");
    expect(result.cards).toEqual([]);
    expect(searchData(result)).toMatchObject({ coverageGaps: ["drink:Guinness"], found: 0, unverified: [{ id: "guinness", requirements: ["drink:Guinness"] }] });
  });

  it("returns nothing rather than a guess when no pub has the asked drink on record", async () => {
    state.venues = [venue({ id: "guinness", name: "The Harp", area: "Soho", drinkText: "guinness ; peroni" })];
    state.pricedVenues = [pricedDrinks("guinness", { pint_name: "Guinness" }, { pint_name: "Peroni" })];
    const result = await search("Show me 5 pubs in Soho that match my interest in gin and beer", 5);
    expect(result.cards).toEqual([]);
    expect(searchData(result)).toMatchObject({ found: 0, coverageGaps: [], unverified: [] });
  });

  const siteRow = (venueId: string | null, amenities: Record<string, string>, overrides: Record<string, unknown> = {}) => ({
    osmId: `node/${venueId ?? "unlinked"}`,
    name: "The Oche",
    venueId,
    sourceUrl: `https://${venueId ?? "unlinked"}.example/`,
    verifiedAt: "2026-08-01",
    amenities,
    ...overrides,
  });
  const dartsTagged = (id: string) =>
    venue({ id, name: `The Oche ${id}`, area: "Soho", cheapestPrice: 4, amenities: { ...noAmenities, darts: true } });

  it("confirms darts and pool only from a dated pub website quote linked to that exact venue", async () => {
    state.venues = ["site", "future", "televised", "unlinked", "elsewhere", "bad-url", "bad-day"].map((id) => dartsTagged(id));
    state.amenityRows = [
      siteRow("site", { darts: "dart board", pool: "two pool tables" }),
      siteRow("future", { darts: "dart board" }, { verifiedAt: "2026-09-01" }),
      siteRow("televised", { darts: "watch the darts on our big screens" }),
      siteRow(null, { darts: "dart board" }),
      siteRow("another-venue", { darts: "dart board" }, { name: "The Oche elsewhere" }),
      siteRow("bad-url", { darts: "dart board" }, { sourceUrl: "not a url" }),
      siteRow("bad-day", { darts: "dart board" }, { verifiedAt: "2026-02-30" }),
    ];
    const darts = await search("Six pubs with a darts board in Soho", 6);
    expect(darts.cards.map((card) => card.venueId)).toEqual(["site"]);
    expect(searchData(darts)).toMatchObject({
      requirements: ["darts"],
      coverageGaps: [],
      found: 1,
      venues: [{ id: "site", evidence: [{ requirement: "darts", source: "Pub website", observedAt: "2026-08-01" }] }],
    });
    expect(searchData(darts).unverified.map((row) => row.id).sort()).toEqual(["bad-day", "bad-url", "elsewhere", "future", "televised", "unlinked"]);
    const pool = await search("Pubs in Soho with a pool table");
    expect(pool.cards.map((card) => card.venueId)).toEqual(["site"]);
  });

  it("drops a quote one host states for several venues", async () => {
    state.venues = ["chain-a", "chain-b"].map((id) => dartsTagged(id));
    state.amenityRows = ["chain-a", "chain-b"].map((id) => siteRow(id, { darts: "dart board" }, { sourceUrl: `https://chain.example/${id}` }));
    const result = await search("Pubs with a darts board in Soho");
    expect(result.cards).toEqual([]);
    expect(searchData(result)).toMatchObject({ coverageGaps: [], found: 0 });
  });

  it.each([
    ["Pubs without a pool table in Hackney", ["not:pool"]],
    ["Pubs that are not dog friendly in Soho", ["not:dogs"]],
    ["Pubs in Soho without Guinness", ["not:drink:Guinness"]],
  ])("names an exclusion it cannot check instead of matching the opposite: %s", async (query, excluded) => {
    const area = query.includes("Hackney") ? "Hackney" : "Soho";
    state.venues = [
      venue({ id: "has-it", name: "The Has It", area, amenities: { ...noAmenities, pool: true }, drinkText: "guinness", features: { dogsWelcome: observed("OpenStreetMap", "2026-07-01") } }),
      venue({ id: "plain", name: "The Plain", area, cheapestPrice: 3 }),
    ];
    state.amenityRows = [siteRow("has-it", { pool: "two pool tables" })];
    state.pricedVenues = [pricedDrinks("has-it", { pint_name: "Guinness" })];
    const result = await search(query);
    expect(result.cards).toEqual([]);
    expect(searchData(result)).toMatchObject({ requirements: excluded, coverageGaps: excluded, found: 0, unverified: [] });
    const positive = await search(query.replace(/without a|not|without/, "with").replace("with dog", "dog"));
    expect(positive.cards.map((card) => card.venueId)).toEqual(["has-it"]);
  });

  const hasEverything = (area: string) => {
    state.venues = [
      venue({ id: "has-it", name: "The Has It", area, amenities: { ...noAmenities, pool: true, darts: true }, drinkText: "guinness ; jameson irish whiskey", features: { dogsWelcome: observed("OpenStreetMap", "2026-07-01") } }),
      venue({ id: "plain", name: "The Plain", area, cheapestPrice: 3 }),
    ];
    state.amenityRows = [siteRow("has-it", { pool: "two pool tables", darts: "dart board" })];
    state.pricedVenues = [pricedDrinks("has-it", { pint_name: "Guinness" }, { pint_name: "Jameson Irish Whiskey" })];
  };

  it.each([
    ["Pubs without (to be clear) a pool table in Hackney", "Hackney", "pool"],
    ["A pool-table-free pub in Hackney", "Hackney", "pool"],
    ["A Guinness-free pub in Hackney", "Hackney", "drink:Guinness"],
    ["Pubs where pool tables are not allowed in Hackney", "Hackney", "pool"],
    ["Pubs where Guinness is not served in Hackney", "Hackney", "drink:Guinness"],
    ["Pubs with free pool tables in Hackney", "Hackney", "pool"],
  ])("confirms no pub when an aside or a trailing negative leaves scope open: %s", async (query, area, key) => {
    hasEverything(area);
    const result = await search(query);
    expect(searchData(result).intent).toMatchObject({ area });
    expect(result.cards).toEqual([]);
    expect(searchData(result).coverageGaps.some((gap) => gap.endsWith(`:${key}`))).toBe(true);
  });

  it("drops website evidence from a page the committed chain list names", async () => {
    state.venues = [dartsTagged("chain-page"), dartsTagged("own-page")];
    state.amenityRows = [
      siteRow("chain-page", { darts: "dart board" }, { sourceUrl: "https://brand.example/our-pubs" }),
      siteRow("own-page", { darts: "dart board" }),
    ];
    state.chainPages = { version: 1, pages: ["brand.example/our-pubs"], quotes: [], readers: {}, quoteReaders: [] };
    const result = await search("Pubs with a darts board in Soho");
    expect(result.cards.map((card) => card.venueId)).toEqual(["own-page"]);
    expect(searchData(result).unverified.map((row) => row.id)).toEqual(["chain-page"]);
    state.chainPages = { version: 1, pages: "not a list" };
    const unreadable = await search("Pubs with a darts board in Soho");
    expect(unreadable.cards).toEqual([]);
    expect(searchData(unreadable).coverageGaps).toEqual(["darts"]);
  });

  it("answers a quiz requirement only from a sourced quiz listing for that pub", async () => {
    state.venues = [
      garden,
      venue({ id: "quiz-only", name: "The Quizzer", area: "Soho", cheapestPrice: 3 }),
      venue({ id: "named-quiz", name: "The Quiz Tavern", area: "Soho", cheapestPrice: 2 }),
    ];
    state.whatsOn = {
      rows: [
        quizRow("garden"),
        quizRow("quiz-only"),
        quizRow("future-observed", { observedAt: "2026-08-16T09:00:00.000Z" }),
        quizRow("music", { kind: "music" }),
      ],
      kindObservedAt: {},
    };
    const both = await search("Five pubs with a garden and a quiz in Soho", 5);
    expect(both.cards.map((card) => card.venueId)).toEqual(["garden"]);
    expect(searchData(both)).toMatchObject({
      requirements: ["garden", "quiz"],
      coverageGaps: [],
      found: 1,
      venues: [{ id: "garden", evidence: [
        { requirement: "garden", source: "OpenStreetMap", observedAt: "2026-07-05" },
        { requirement: "quiz", source: "Venue site", observedAt: "2026-08-14T09:00:00.000Z" },
      ] }],
    });
    const quiz = await search("Two pubs with a quiz in Soho", 2);
    expect(quiz.cards.map((card) => card.venueId).sort()).toEqual(["garden", "quiz-only"]);
  });

  it.each([
    ["tonight", "2026-08-15T21:30:00.000Z", "2026-08-22T21:30:00.000Z"],
    ["today", "2026-08-15T21:30:00.000Z", "2026-08-16T00:30:00.000Z"],
    ["this weekend", "2026-08-16T21:30:00.000Z", "2026-08-17T21:30:00.000Z"],
    ["tomorrow", "2026-08-16T21:30:00.000Z", "2026-08-17T21:30:00.000Z"],
    ["on Monday", "2026-08-17T21:30:00.000Z", "2026-08-18T21:30:00.000Z"],
  ])("requires quiz evidence in the requested time: %s", async (when, matchingStart, otherStart) => {
    state.venues = [
      venue({ id: "matching", name: "The Matching Pub", area: "Soho" }),
      venue({ id: "other-time", name: "The Other Pub", area: "Soho" }),
    ];
    state.whatsOn = {
      rows: [
        quizRow("other-time", { startsAt: otherStart }),
        quizRow("matching", { startsAt: matchingStart }),
      ],
      kindObservedAt: {},
    };
    const query = `Show me two pubs with a quiz ${when} in Soho`;
    expect(routeAskDeterministically(query)[0]?.name).toBe("search_venues");

    const result = await search(query, 2);

    expect(result.ok).toBe(true);
    expect(result.cards.map((card) => card.venueId)).toEqual(["matching"]);
    expect(searchData(result)).toMatchObject({ found: 1, venues: [{ id: "matching" }] });
    expect(result.proposals.flatMap((proposal) => proposal.kind === "open_venue" ? [proposal.venueId] : [])).toEqual(["matching"]);
  });

  it.each([
    ["degraded", () => { state.whatsOnReadStatus = "degraded"; }],
    ["throwing", () => { state.whatsOnThrows = true; }],
  ])("fails a quiz requirement closed and names the gap when the listings read is %s", async (_label, breakRead) => {
    state.venues = [garden];
    state.whatsOn = { rows: [quizRow("garden")], kindObservedAt: {} };
    breakRead();
    const result = await search("Pubs with a garden and a quiz in Soho");
    expect(result.cards).toEqual([]);
    expect(searchData(result)).toMatchObject({ requirements: ["garden", "quiz"], coverageGaps: ["quiz"], found: 0 });
  });

  it.each([
    "Pubs in Camden",
    "Quiet pubs in Covent Garden",
    "Pubs near Hatton Garden",
  ])("does not read a place name as a drink or a garden: %s", async (query) => {
    const area = /Camden/.test(query) ? "Camden" : query.includes("Covent") ? "Covent Garden" : "Hatton Garden";
    state.venues = [
      venue({ id: "a", name: "The First", area, ...(area === "Camden" ? CAMDEN_TOWN : {}) }),
      venue({ id: "b", name: "The Second", area, ...(area === "Camden" ? CAMDEN_TOWN : {}), cheapestPrice: 4 }),
    ];
    const result = await search(query);
    expect(result.cards.map((card) => card.venueId).sort()).toEqual(["a", "b"]);
    expect(searchData(result).requirements).toEqual([]);
  });
});

describe("propose_plan hard requirements", () => {
  type PlanData = { stops?: { id: string }[]; requirements?: string[]; coverageGaps?: string[] };
  const observed = (source: VenueFeatureSource, observedAt: string): VenueFeatureObservation => [true, source, observedAt];
  const soho = (id: string, index: number, gardened: boolean) => venue({
    id,
    name: `The ${id}`,
    area: "Soho",
    lat: 51.513 + index * 0.0007,
    lng: -0.133,
    cheapestPrice: 3 + index * 0.1,
    ...(gardened ? { features: { garden: observed("OpenStreetMap", "2026-07-01") } } : {}),
  });
  const plan = (query: string) => runAskTool("propose_plan", { query }, ctx({ query }));
  const draftIds = (result: Awaited<ReturnType<typeof plan>>) =>
    result.proposals.flatMap((proposal) => proposal.kind === "draft_plan" ? [proposal.stopIds] : []);

  it("drafts only pubs that meet the asked requirement, in the counted number of stops", async () => {
    state.venues = [
      ...["g1", "g2", "g3", "g4", "g5"].map((id, index) => soho(id, index, true)),
      ...["n1", "n2", "n3"].map((id, index) => soho(id, index + 5, false)),
    ];
    const result = await plan("Plan a crawl of five pubs with beer gardens in Soho");
    const stops = (result.data as PlanData).stops?.map((stop) => stop.id) ?? [];
    expect(result.ok).toBe(true);
    expect(stops).toHaveLength(5);
    expect(stops.every((id) => id.startsWith("g"))).toBe(true);
    expect(draftIds(result)).toEqual([stops]);
  });

  it("drafts nothing and offers no unqualified pub when too few meet the requirement", async () => {
    state.venues = [soho("g1", 0, true), ...["n1", "n2", "n3"].map((id, index) => soho(id, index + 1, false))];
    const result = await plan("Plan a crawl of three pubs with beer gardens in Soho");
    expect(result.ok).toBe(false);
    expect(draftIds(result)).toEqual([]);
    expect(result.cards.map((card) => card.venueId)).toEqual(["g1"]);
    expect(result.data).toMatchObject({ requirements: ["garden"], coverageGaps: [] });
  });
});

describe("cheapest_pint_near", () => {

  it.each([{ area: "Camden" }, { area: "London" }, { venueName: "The Lamb" }])("keeps a future-dated sourced pint for %j", async (args) => {
    state.venues = [
      venue({ id: "anchor", name: "The Lamb", cheapestPrice: null }),
      venue({ id: "valid", name: "Pub Valid", cheapestPrice: 5, priceObservedAt: "2026-08-15T19:00:00Z" }),
      venue({ id: "future", name: "Pub Future", cheapestPrice: 3, priceObservedAt: "2026-08-15T21:00:00Z" }),
    ];
    const result = await runAskTool("cheapest_pint_near", args, ctx());
    expect(result.cards.map((card) => card.venueId)).toEqual(["future", "valid"]);
  });

  it("ranks the listed pints round a named pub and leaves the anchor out", async () => {
    state.venues = [
      venue({ id: "anchor", name: "The Lamb", cheapestPrice: 4 }),
      venue({ id: "near-cheap", name: "The Crown", lat: 51.5005, cheapestPrice: 4.5 }),
      venue({ id: "near-dear", name: "The Ship", lat: 51.5008, cheapestPrice: 6.2 }),
    ];
    const result = await runAskTool("cheapest_pint_near", { venueName: "The Lamb" }, ctx());
    expect(result.ok).toBe(true);
    expect(result.cards.map((card) => card.venueId)).toEqual(["near-cheap", "near-dear"]);
    expect(result.answerHint).toContain("The Crown at £4.50");
    for (const card of result.cards) {
      expect(card.provenance?.label).toBe("Pub menu. Link unavailable.");
      expect(card.note).toContain("Drink not recorded");
    }
  });

  it("keeps equal-price pubs with their own drink, stated serving, publisher and day, never a price tie's", async () => {
    const record = (id: string, cheapestPrice: number | null) => ({ id, cheapestPrice, prices: [{ price_gbp: 5, pint_name: "RECORD LAGER", pub_url: "https://www.pint-prices.com/pub/x", scraped_at_values: "2026-01-12T12:00:00+00:00" }] }) as Venue;
    state.venues = [
      venue({ id: "first", name: "First Arms", area: "Greenwich", cheapestPrice: 5, cheapestPint: "First lager", measure: "pint", priceSource: "First menu", priceObservedAt: "2026-01-12" }),
      venue({ id: "second", name: "Second Arms", area: "Greenwich", cheapestPrice: 5, cheapestPint: "Second ale", priceSource: "Second menu", priceObservedAt: "2026-02-14" }),
      venue({ id: "third", name: "Third Arms", area: "Greenwich", cheapestPrice: 5, priceSource: "Pint Prices", priceObservedAt: "2026-01-12" }),
      venue({ id: "fourth", name: "Fourth Arms", area: "Greenwich", cheapestPrice: 6, cheapestPint: "Bud Light", priceSource: "Spooners", priceObservedAt: "2026-02-14" }),
      venue({ id: "fifth", name: "Fifth Arms", area: "Greenwich", cheapestPrice: 6, priceSource: "Pint Prices", priceObservedAt: "2026-01-13" }),
    ];
    state.pricedVenues = [record("first", 5), record("second", 5), record("third", 5), record("fourth", null), record("fifth", 6)];
    const result = await runAskTool("cheapest_pint_near", { area: "Greenwich", limit: 5 }, ctx());
    expect(result.cards.map((card) => [card.venueId, card.price, card.note])).toEqual([["first", 5, "First lager · Pint"], ["second", 5, "Second ale"], ["third", 5, "Record Lager"], ["fourth", 6, "Bud Light"], ["fifth", 6, "Drink not recorded"]]);
    for (const sources of [result.cards.map((card) => card.provenance), result.provenance]) expect(sources.map((source) => source?.label)).toEqual(["First menu. Link unavailable.", "Second menu. Link unavailable.", "Pint Prices. Link unavailable.", "Spooners. Link unavailable.", "Pint Prices. Link unavailable."]);
    expect(result.proposals.every((proposal) => proposal.kind === "open_venue")).toBe(true);
  });

  it("answers bare London city-wide and refuses unknown districts", async () => {
    state.venues = [
      venue({ id: "camden", name: "The Crown", area: "Camden", cheapestPrice: 4.2 }),
      venue({ id: "hackney", name: "The Ship", area: "Hackney", cheapestPrice: 3.8 }),
      venue({ id: "city", name: "The Anchor", area: "City of London", cheapestPrice: 5.1 }),
    ];
    const london = await runAskTool("cheapest_pint_near", { area: "London" }, ctx());
    expect(london.ok).toBe(true);
    expect(london.cards.map((card) => card.venueId)).toEqual([
      "hackney",
      "camden",
      "city",
    ]);
    expect(london.answerHint).toContain("Cheapest pints in London");

    const soho = await runAskTool("cheapest_pint_near", { area: "Soho" }, ctx());
    expect(soho.ok).toBe(true);
    expect(soho.cards.length).toBeGreaterThan(0);
    expect(soho.answerHint).toContain("Soho");
  });

  it("refuses a positional pronoun rather than landing on a pub that spells it", async () => {
    state.venues = [
      venue({ id: "bex", name: "Bexleyheath Working Mens Club", cheapestPrice: 3 }),
      venue({ id: "us", name: "The Custom House", cheapestPrice: 4 }),
    ];
    for (const query of ["cheapest pint near me", "cheapest pint near us"]) {
      const [call] = routeAskDeterministically(query);
      expect(call?.name).toBe("cheapest_pint_near");
      const result = await runAskTool("cheapest_pint_near", defined(call).args, ctx({ query }));
      expect(result.ok).toBe(false);
      expect(result.cards).toHaveLength(0);
      expect(result.answerHint).toBe(CHEAPEST_NEAR_NO_ANCHOR);
    }
  });

  it("never turns a place word it cannot place into a pub", async () => {
    // The pack files a pub under its BOROUGH, so a district word resolves to no
    // area. The Angel sits in Hillingdon, nowhere near Islington's Angel.
    state.venues = [
      venue({ id: "angel", name: "The Angel", area: "Hillingdon", cheapestPrice: 4 }),
      venue({ id: "crown", name: "The Crown", area: "Hillingdon", cheapestPrice: 4.5 }),
    ];
    const [call] = routeAskDeterministically("cheapest pint in Tyburnia");
    expect(call?.name).toBe("cheapest_pint_near");
    const result = await runAskTool("cheapest_pint_near", defined(call).args, ctx());
    expect(result.ok).toBe(false);
    expect(result.answerHint).toBe(CHEAPEST_NEAR_NO_ANCHOR);
    expect(result.cards).toHaveLength(0);
    expect(result.answerHint).not.toContain("Tyburnia");
  });
});

describe("tonight_now", () => {
  it("splits running from still-to-start and never claims a crowd reading", async () => {
    state.whatsOn = {
      rows: [
        {
          id: "running",
          placeName: "The Lamb",
          kind: "quiz",
          title: "Quiz night",
          startsAt: "2026-08-15T20:00:00.000Z",
          endsAt: "2026-08-15T22:00:00.000Z",
          source: { label: "Venue site", url: "https://example.com" },
          observedAt: "2026-08-15T09:00:00.000Z",
          confidence: "listed",
        },
        {
          id: "later",
          placeName: "The Crown",
          kind: "music",
          title: "Live set",
          startsAt: "2026-08-15T22:30:00.000Z",
          endsAt: "2026-08-16T00:00:00.000Z",
          source: { label: "Venue site", url: "https://example.com" },
          observedAt: "2026-08-15T09:00:00.000Z",
          confidence: "listed",
        },
      ],
      kindObservedAt: {},
    };
    const result = await runAskTool("tonight_now", {}, ctx());
    expect(result.ok).toBe(true);
    expect(result.answerHint).toContain("1 on right now");
    expect(result.answerHint).toContain("1 still to start tonight");
    expect(result.answerHint).toContain("No live crowd reading yet");
    expect(result.cards[0]?.note).toBe("On right now");
  });

  it("prints no bare figure for a listed night, and keeps the deal's own", async () => {
    // A kind=event priceGbp is a TICKET price. It belongs to the /out card,
    // worded "Tickets from £X" beside its source credit; a Pub Pal card prints
    // `price` as a bare figure, which in this product reads as a drink price.
    state.whatsOn = {
      rows: [
        {
          id: "ticketed",
          placeName: "Soho Theatre",
          kind: "event",
          title: "A Night at the Playhouse",
          startsAt: "2026-08-15T20:00:00.000Z",
          endsAt: "2026-08-15T22:00:00.000Z",
          priceGbp: 23.5,
          source: { label: "Ticketmaster", url: "https://www.ticketmaster.co.uk/event/1" },
          observedAt: "2026-08-15T09:00:00.000Z",
          confidence: "listed",
        },
        {
          id: "priced-deal",
          placeName: "The Lamb",
          kind: "deal",
          title: "Two for one",
          startsAt: "2026-08-15T20:00:00.000Z",
          endsAt: "2026-08-15T22:00:00.000Z",
          priceGbp: 4.5,
          source: { label: "Venue site", url: "https://example.com" },
          observedAt: "2026-08-15T09:00:00.000Z",
          confidence: "listed",
        },
      ],
      kindObservedAt: {},
    };
    const result = await runAskTool("tonight_now", {}, ctx());
    const byKey = new Map(result.cards.map((card) => [card.key, card]));
    expect(byKey.get("ticketed")?.price).toBeNull();
    expect(byKey.get("priced-deal")?.price).toBe(4.5);
    expect(JSON.stringify(result.cards)).not.toContain("23.5");
  });

  it("never says a date-only listing has or has not started", async () => {
    // Common (and a bare-date Skiddle listing) publishes a DAY and no clock
    // time. Calling it "still to start tonight" is a claim about a start the
    // source withheld, so the card carries the source's own line instead.
    state.whatsOn = {
      rows: [
        {
          id: "date-only",
          placeName: "Camberwell",
          kind: "event",
          title: "Sunday roast club",
          startsDate: "2026-08-15",
          timeEvidence: "Date listed, start time not published",
          source: { label: "common", url: "https://www.common-social.com/post/abc" },
          observedAt: "2026-08-15T09:00:00.000Z",
          confidence: "listed",
        },
      ],
      kindObservedAt: {},
    };
    const result = await runAskTool("tonight_now", {}, ctx());
    expect(result.cards).toHaveLength(1);
    expect(result.cards[0]?.note).toBe("Date listed, start time not published");
    expect(result.cards[0]?.note).not.toContain("start tonight");
    expect(result.cards[0]?.note).not.toContain("right now");
    // The summary counts it on its own, so it inflates neither running nor
    // still-to-start, and the answer is not "nothing sourced" either.
    expect(result.answerHint).toContain("1 listed tonight with no start time");
    expect(result.answerHint).not.toContain("still to start");
    expect(result.answerHint).not.toContain("Nothing sourced");
  });

  it("degrades on a read that answered degraded, not only on one that threw", async () => {
    // The bundled read stopped throwing and started reporting itself. Zero rows
    // from a read that did not run must not answer "Nothing sourced tonight".
    state.whatsOnReadStatus = "degraded";
    const result = await runAskTool("tonight_now", { area: "Soho" }, ctx());
    expect(result.degraded).toBe(true);
    expect(result.answerHint).toContain("couldn't read tonight's listings");
    expect(result.answerHint).not.toContain("Nothing sourced");
  });
});

describe("venue_drinks", () => {

  it.each([
    [{ priceObservedAt: "2026-07-03" }, "Pub menu."],
    [{ priceSource: undefined, priceObservedAt: undefined }, "On record"],
    [{ priceObservedAt: "2026-08-16" }, "Pub menu."],
  ])("labels the listed pint card from its own row: %o", async (evidence, label) => {
    state.venues = [venue({ id: "v1", name: "The Lamb", cheapestPrice: 5, ...evidence })];
    const result = await runAskTool("venue_drinks", { venueName: "The Lamb" }, ctx({ query: "Drink prices at The Lamb" }));
    expect(result.cards.find((card) => card.key === "v1:listed")?.provenance).toEqual({ kind: "directory", label });
  });

  it.each([
    "Wine prices at The Lamb", "Prices for wine at The Lamb", "Wine costs at The Lamb", "Costs of wine at The Lamb",
    "Wine prices at The Lamb this evening?", "Wine prices now at The Lamb?", "Wine later prices at The Lamb?",
  ])("routes raw provider-selected pint pricing to recorded wine for %s", async (query) => {
    state.venues = [venue({ id: "v1", name: "The Lamb", cheapestPrice: 5 })];
    state.prices = { prices: [price({ drinkCategory: "wine", priceGbp: 8 })], degraded: false };
    const result = await runAskTool("venue_prices", { venueId: "v1" }, ctx({ query }));
    expect(result.tool).toBe("venue_drinks");
    expect(result.cards.map((card) => card.price)).toEqual([8]);
    expect(result.priceEvidence).toMatchObject([{ category: "wine", priceGbp: 8, serving: null }]);
  });

  it.each([
    "How much is a pint and food at The Lamb?",
    "How much is a pint with food at The Lamb?",
    "Burger costs in Camden",
  ])("refuses unsupported mixed, brand or serving claims at the raw tool seam: %s", async (query) => {
    state.venues = [venue({ id: "v1", name: "The Lamb", cheapestPrice: 5 })];
    const result = await runAskTool("venue_prices", { venueId: "v1" }, ctx({ query }));
    expect(result).toMatchObject({ ok: false, cards: [], proposals: [], priceEvidence: [] });
    expect(result.answerHint).toMatch(/can't|cannot|not prices for that item/i);
  });

  it.each(["How much is a pint at The Lamb?", "How much is a pint at The Lamb now?", "How much is a pint later at The Lamb?"])("states the one pint price that the map shows and excludes wine evidence: %s", async (query) => {
    state.venues = [venue({ id: "v1", name: "The Lamb", cheapestPrice: 5 })];
    state.prices = {
      prices: [
        price({ drinkCategory: "beer", priceGbp: 5.4, submittedAt: Date.now() }),
        price({ drinkCategory: "wine", priceGbp: 8, submittedAt: Date.now() }),
      ],
      degraded: false,
    };
    const result = await runAskTool("venue_prices", { venueId: "v1" }, ctx({ query }));
    expect(result.tool).toBe("venue_prices");
    expect(result.cards.map((card) => card.price)).toEqual([5.4]);
    expect(result.answerHint).toContain("£5.40");
    expect(result.answerHint).not.toContain("£5.00");
    expect([result.answerHint, ...result.cards.map((card) => card.note)].join(" ")).not.toMatch(/people-logged|corroborated|listed index|Source read/);
    expect(result.priceEvidence).toMatchObject([
      { kind: "community-category", category: "beer", priceGbp: 5.4, serving: null },
    ]);
  });

  it("states missing wine coverage instead of supplying an available pint", async () => {
    state.venues = [venue({ id: "v1", name: "The Lamb", cheapestPrice: 5 })];
    state.prices = { prices: [price({ drinkCategory: "beer", priceGbp: 5.4 })], degraded: false };
    const result = await runAskTool("venue_drinks", { venueId: "v1", drinkCategory: "wine" }, ctx());
    expect(result.cards).toEqual([]);
    expect(result.data).toMatchObject({ drinks: [], listedPint: null });
    expect(result.answerHint).toBe("No wine prices recorded at The Lamb yet. No matching menu item prices.");
    expect(result.proposals).toMatchObject([{ kind: "open_venue", venueId: "v1" }]);
  });

  it.each([false, true])("gives the confirmed pint alone, as venue_prices does, when degraded=%s", async (degraded) => {
    state.venues = [venue({ id: "v1", name: "The Lamb", cheapestPrice: 5 })];
    state.prices = {
      prices: [price({ drinkCategory: "beer", priceGbp: 5.4 }), price({ drinkCategory: "wine", priceGbp: 8 })],
      degraded,
    };
    const result = await runAskTool("venue_drinks", { venueId: "v1", drinkCategory: "beer" }, ctx());
    expect(result.answerHint).toBe(`${degraded ? "Some beer prices could not be read at The Lamb. " : ""}The Lamb: 1 beer price. Pint: £5.40. No matching menu item prices.`);
    expect(result.cards.map((card) => [card.price, card.provenance?.kind])).toEqual([[5.4, "community-price"]]);
    expect(result.priceEvidence).toMatchObject([{ kind: "community-category", category: "beer", priceGbp: 5.4, reportedAt: NOW - 86_400_000, serving: null }]);
  });

  it("answers the listed pint, not a report that nobody confirmed", async () => {
    state.venues = [venue({ id: "v1", name: "The Lamb", cheapestPrice: 6.15 })];
    state.prices = { prices: [price({ drinkCategory: "beer", priceGbp: 4.21, corroborations: 1 })], degraded: false };
    for (const tool of ["venue_drinks", "venue_prices"] as const) expect((await runAskTool(tool, { venueId: "v1" }, ctx())).cards.map((card) => card.price)).toEqual([6.15]);
  });

  it("resolves a routed short pub name but never a borough", async () => {
    state.venues = [
      venue({ id: "lamb", name: "The Lamb", area: "Camden", cheapestPrice: 4 }),
      venue({ id: "head", name: "Camden Head", area: "Camden", cheapestPrice: 5 }),
    ];
    const named = await runAskTool("venue_drinks", { venueName: "Lamb" }, ctx());
    expect(named.ok).toBe(true);
    expect(named.data).toMatchObject({ venueId: "lamb" });

    const areaWord = await runAskTool("venue_drinks", { venueName: "Camden" }, ctx());
    expect(areaWord.ok).toBe(false);
    expect(areaWord.answerHint).toContain("Name a listed pub");
    expect(areaWord.cards).toHaveLength(0);
  });

  it("says nobody has logged one rather than inventing a figure", async () => {
    state.venues = [venue({ id: "v1", name: "The Lamb", cheapestPrice: null })];
    const result = await runAskTool("venue_drinks", { venueId: "v1" }, ctx());
    expect(result.cards).toHaveLength(0);
    expect(result.answerHint).toContain("No drink prices recorded at The Lamb yet");
  });
});

describe("find_desk", () => {
  it("says no seat data yet outside London", async () => {
    const result = await runAskTool("find_desk", { area: "Angel" }, ctx({ cityId: "manchester" }));
    expect(result.ok).toBe(true);
    expect(result.cards).toHaveLength(0);
    expect(result.answerHint).toContain("No seat data yet");
    expect(result.answerHint).not.toContain("Tyburnia");
  });

});

describe("report_occupancy", () => {
  it("proposes a crowd report and writes nothing until confirm", async () => {
    state.venues = [venue({ id: "v1", name: "The Lamb" })];
    const result = await runAskTool(
      "report_occupancy",
      { venueName: "The Lamb", level: "rammed" },
      ctx(),
    );
    expect(result.ok).toBe(true);
    expect(result.proposals).toHaveLength(1);
    expect(result.proposals[0]).toMatchObject({
      kind: "report_occupancy",
      venueId: "v1",
      level: "full",
    });
    expect(result.answerHint).toContain("Nothing is saved until you confirm.");
  });

  it("refuses a place word that would only land on a pub by prefix", async () => {
    // Each of these SHARES its first word with a London place. A district word
    // may not become the pub on the other side of the city.
    state.venues = [
      venue({ id: "angel", name: "The Angel Hillingdon", area: "Hillingdon" }),
      venue({ id: "mayfair", name: "The Mayfair Tavern", area: "Wandsworth" }),
      venue({ id: "clapham", name: "The Clapham North", area: "Lambeth" }),
    ];

    const occ = await runAskTool(
      "report_occupancy",
      { venueName: "Angel", level: "it's rammed" },
      ctx(),
    );
    expect(occ.answerHint).toContain("Name the pub");
    expect(occ.answerHint).not.toContain("The Angel Hillingdon");

    const drinks = await runAskTool("venue_drinks", { venueName: "Mayfair" }, ctx());
    expect(drinks.answerHint).toBe(VENUE_DRINKS_NO_VENUE);

    const clapham = await runAskTool(
      "report_occupancy",
      { venueName: "Clapham", level: "it's rammed" },
      ctx(),
    );
    expect(clapham.answerHint).not.toContain("The Clapham North");
    expect(clapham.answerHint).toContain("Name the pub");
  });
});

describe("venue_prices read availability", () => {
  it.each([false, true])("requires a complete community read before estimating when degraded=%s", async (degraded) => {
    state.venues = [venue({ id: "unpriced-test-pub", name: "Unpriced Arms", cheapestPrice: null, zone: 2 })];
    state.prices = { prices: [], degraded };
    const result = await runAskTool("venue_prices", { venueId: "unpriced-test-pub" }, ctx());
    expect(result.data).toMatchObject({ communityDegraded: degraded });
    const estimate = (result.data as { estimate: { estimateGbp: number; basis: string; sampleSize: number } | null }).estimate;
    if (degraded) {
      expect(estimate).toBeNull();
      expect(result.degraded).toBe(true);
      expect(result.answerHint).toContain("could not be read");
      expect(result.answerHint).not.toContain("no corroborated");
      expect(result.cards[0]?.note).toContain("couldn't read");
      expect(result.cards[0]?.note).not.toContain("No recorded pint");
    } else {
      const index = JSON.parse(readFileSync("public/data/venues_slim.json", "utf8")) as {
        rows: { id: string; zone?: number; kind?: string | null; measure?: string | null; priceSource?: string | null; cheapestPrice?: number | null }[];
        chainPintVenueIds?: string[];
      };
      const pubs = index.rows.filter((row) => row.zone === 2 && (row.kind == null || row.kind === "pub")
        && row.priceSource !== "Cheapest Pint" && typeof row.cheapestPrice === "number" && Number.isFinite(row.cheapestPrice));
      expect(pubs.every((row) => row.measure == null || row.measure === "pint")).toBe(true);
      const chainIds = new Set(index.chainPintVenueIds ?? []), prices = pubs.flatMap((row) => Array(chainIds.has(row.id) ? 1 : 10).fill(row.cheapestPrice as number) as number[])
        .sort((a, b) => a - b);
      expect(pubs.length).toBeGreaterThanOrEqual(10);
      const middle = Math.floor(prices.length / 2);
      const median = prices.length % 2 ? prices[middle]! : (prices[middle - 1]! + prices[middle]!) / 2;
      expect(estimate).toMatchObject({ basis: "zone_median", estimateGbp: median, sampleSize: pubs.length });
      expect(result.answerHint).toContain(`pint £${median.toFixed(2)}.`);
      expect(result.answerHint).not.toMatch(/estimate|recorded pint|Zone 2/i);
    }
  });
  it("retains recorded prices when a community read fails", async () => {
    state.venues = [venue({ id: "priced-test-pub", name: "Listed Arms", cheapestPrice: 5, zone: 2 })];
    state.prices = { prices: [], degraded: true };
    const result = await runAskTool("venue_prices", { venueId: "priced-test-pub" }, ctx());
    expect(result.data).toMatchObject({ curatedPrice: 5, estimate: null });
    expect(result.cards[0]?.price).toBe(5);
    expect(result.answerHint).toContain("could not be read");
    expect(result.answerHint).toContain("pint £5.00");
    expect(result.answerHint).not.toContain("no corroborated");
  });
});
