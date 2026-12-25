import { describe, it, expect, vi } from "vitest";
import {
  groupVenuePrices,
  initialFilters,
  filterVenues,
  buildCrawlRoute,
  corroboratedPriceDrop,
  crawlSummary,
  mergeVenueDrops,
  provisionalPriceDrop,
  stableVenueIdFromKey,
  venueGroupingKey,
  type SummaryDrop,
  type VenuePrice,
  type Filters,
} from "@/lib/venues";
import { defined } from "@/__tests__/helpers/defined";

vi.mock("@/lib/comparableVenuePint", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/comparableVenuePint")>();
  return { ...actual, comparableVenuePint: vi.fn(actual.comparableVenuePint) };
});

function makeRow(overrides: Partial<VenuePrice> = {}): VenuePrice {
  return {
    app_price_id: "",
    pub_name: "The Test Arms",
    pint_name: "Lager",
    price_gbp: 6,
    price_text: "",
    address: "1 Test Street",
    latitude: 51.5,
    longitude: -0.1,
    boroughs_visible: "",
    boroughs_raw_embedded_non_anomaly: "",
    boroughs_raw_embedded_site_anomaly: "",
    primary_borough: "Camden",
    rank_visible_borough: "",
    estimated_average_price_text: "",
    pub_url: "",
    constructed_pub_url: "",
    borough_urls: "",
    website: "",
    booking_link: "",
    image_url: "",
    description: "",
    comment: "",
    food: "",
    cocktails: "",
    beer_garden: "",
    live_sports: "",
    live_music: "",
    pub_quiz: "",
    darts: "",
    pool: "",
    happy_hour: "",
    karaoke: "",
    cool: "",
    source_datasets: "",
    source_row_count: 1,
    has_visible_borough_row: false,
    has_raw_embedded_map_row: false,
    has_individual_pub_page_row: false,
    is_clean_canonical_app_row: true,
    data_quality_notes: "",
    ...overrides,
  };
}

function makeFilters(overrides: Partial<Filters> = {}): Filters {
  return {
    ...initialFilters,
    maxPrice: 100,
    stopCount: 4,
    routeWindow: 25,
    ...overrides,
  };
}

describe("groupVenuePrices", () => {
  it("stores empty bookingLink when only non-http booking values exist", () => {
    const venues = groupVenuePrices([
      makeRow({ booking_link: "mailto:book@pub.example" }),
      makeRow({ pint_name: "Ale", price_gbp: 5, booking_link: "   " }),
    ]);
    expect(defined(venues[0]).bookingLink).toBe("");
  });

  it("cheapestPrice is the min numeric price and a null never wins", () => {
    const venues = groupVenuePrices([
      makeRow({ pint_name: "Ale", price_gbp: 7 }),
      makeRow({ price_gbp: null }),
      makeRow({ pint_name: "Lager", price_gbp: 4.5 }),
    ]);
    expect(defined(venues[0]).cheapestPrice).toBe(4.5);
  });

  it("uses stable venue ids from the grouping key instead of array order", () => {
    const left = makeRow({ pub_name: "The Crown", address: "1 High Street", latitude: 51.5 });
    const right = makeRow({ pub_name: "The Anchor", address: "2 River Road", latitude: 51.6 });

    const original = groupVenuePrices([left, right]);
    const reversed = groupVenuePrices([right, left]);

    expect(original.find((venue) => venue.name === "The Crown")?.id).toBe(
      reversed.find((venue) => venue.name === "The Crown")?.id,
    );
    expect(original.find((venue) => venue.name === "The Crown")?.id).toBe(
      stableVenueIdFromKey(venueGroupingKey(left)),
    );
  });
});

describe("filterVenues", () => {
  it("maxPrice excludes pricier venues but a null-price venue passes", () => {
    const pricey = groupVenuePrices([makeRow({ address: "A", price_gbp: 9, pub_url: "https://example.com/menu", scraped_at_values: "2026-01-01T12:00:00Z" })]);
    const nullPrice = groupVenuePrices([makeRow({ address: "B", price_gbp: null })]);
    const unsourced = groupVenuePrices([makeRow({ address: "C", price_gbp: 9 })]);
    expect(filterVenues(pricey, makeFilters({ maxPrice: 6 }))).toHaveLength(0);
    expect(filterVenues(nullPrice, makeFilters({ maxPrice: 6 }))).toHaveLength(1);
    expect(filterVenues(unsourced, makeFilters({ maxPrice: 6 }))).toHaveLength(1);
    const overTen = groupVenuePrices([makeRow({ address: "D", price_gbp: 12, pub_url: "https://example.com/menu", scraped_at_values: "2026-01-01T12:00:00Z" })]);
    expect(filterVenues(overTen, makeFilters({ maxPrice: 11 }))).toHaveLength(0);
    expect(filterVenues(overTen, makeFilters({ maxPrice: 12.5 }))).toHaveLength(1);
  });

  // A pub whose only drink evidence is a bare brand name — "GUINNESS" says
  // neither "beer" nor "stout" — so the category comes from the slim-index hint
  // and the subtype has to come from brand knowledge.
});

describe("cheapest crawl price evidence", () => {
  it("keeps a half pint out of the cheapest route without changing venue visibility", () => {
    const pubs = groupVenuePrices([
      makeRow({ pub_name: "Half", address: "A", pint_name: "Half pint", price_gbp: 3.4, pub_url: "https://pub.example/menu", scraped_at_values: "2026-01-01" }),
      makeRow({ pub_name: "Pint", address: "B", price_gbp: 5, pub_url: "https://pub.example/menu", scraped_at_values: "2026-01-01" }),
    ]);
    expect(pubs).toHaveLength(2);
    expect(buildCrawlRoute(pubs, makeFilters({ crawlStyle: "cheapest", stopCount: 2 })).map((pub) => pub.name)).toEqual(["Pint"]);
  });

  it("never builds a leg longer than the max walk setting", () => {
    // Two pubs about 1.7km apart (0.0153 degrees of latitude): inside the old
    // 1.9km bucket for a 20-minute setting, but 1.7km at 4.8km/h is a
    // 22-minute leg, so the 20-minute promise must keep them apart. At
    // 25 minutes (2.0km) the same pair joins up.
    const pubs = groupVenuePrices([
      makeRow({ pub_name: "Near", address: "A", latitude: 51.5, longitude: -0.1, price_gbp: 5, pub_url: "https://pub.example/menu", scraped_at_values: "2026-01-01" }),
      makeRow({ pub_name: "Far", address: "B", latitude: 51.5153, longitude: -0.1, price_gbp: 5, pub_url: "https://pub.example/menu", scraped_at_values: "2026-01-01" }),
    ]);
    expect(buildCrawlRoute(pubs, makeFilters({ stopCount: 2, routeWindow: 20 }))).toHaveLength(1);
    expect(buildCrawlRoute(pubs, makeFilters({ stopCount: 2, routeWindow: 25 }))).toHaveLength(2);
  });
});

describe("buildCrawlRoute", () => {
  it("returns at most stopCount stops with no duplicate ids", () => {
    const venues = groupVenuePrices([
      makeRow({ address: "A", latitude: 51.5, longitude: -0.1 }),
      makeRow({ address: "B", latitude: 51.501, longitude: -0.1 }),
      makeRow({ address: "C", latitude: 51.502, longitude: -0.1 }),
      makeRow({ address: "D", latitude: 51.503, longitude: -0.1 }),
      makeRow({ address: "E", latitude: 51.504, longitude: -0.1 }),
    ]);
    const route = buildCrawlRoute(venues, makeFilters({ stopCount: 3 }));
    expect(route.length).toBeLessThanOrEqual(3);
    const ids = route.map((v) => v.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("mergeVenueDrops", () => {
  // A fixed clock keeps the 30-day age window deterministic. Drops default to
  // one day old (in window) and carry a handle so corroboration can count
  // independent drinkers.
  const NOW = Date.parse("2026-06-02T10:00:00.000Z");

  function makeSummaryDrop(overrides: Partial<SummaryDrop> = {}): SummaryDrop {
    return {
      drink: "Lager",
      priceGbp: null,
      passedDownNote: "",
      provenance: "contributor",
      createdAt: "2026-06-01T10:00:00.000Z",
      handle: "first_drinker",
      ...overrides,
    };
  }

  // A corroborated pair: two independent drinkers, in window, agreeing within
  // the shared tolerance. The minimum a price needs to move the map.
  function corroboratedPair(priceGbp = 4.5): SummaryDrop[] {
    return [
      makeSummaryDrop({
        priceGbp,
        handle: "first_drinker",
        authorityKey: "venue-authority-a",
      }),
      makeSummaryDrop({
        priceGbp,
        handle: "second_drinker",
        authorityKey: "venue-authority-b",
        createdAt: "2026-05-31T10:00:00.000Z",
      }),
    ];
  }

  // A venue with no editorial heritage note → hasStory starts false.
  function plainVenue() {
    return defined(groupVenuePrices([makeRow({ pub_name: "The Nothing", price_gbp: 6 })])[0]);
  }

  it("a lone uncorroborated drop never moves cheapestPrice or the contributor layer (AGENTS.md pin law: an uncorroborated report cannot reach either lane)", () => {
    const venue = plainVenue();
    const [merged] = mergeVenueDrops(
      [defined(venue)],
      new Map([[defined(venue).id, [makeSummaryDrop({ priceGbp: 4.5 })]]]),
      NOW,
    );
    expect(defined(merged).cheapestPrice).toBe(defined(venue).cheapestPrice);
    expect(defined(merged).cheapestPint).toBe(defined(venue).cheapestPint);
    expect(defined(merged).latestContributorPrice).toBeNull();
    expect(defined(merged).latestContributorAt).toBeNull();
  });

  it("two drops from the SAME handle stay one report - no self-corroboration", () => {
    const venue = plainVenue();
    const [merged] = mergeVenueDrops(
      [defined(venue)],
      new Map([
        [
          defined(venue).id,
          [
            makeSummaryDrop({ priceGbp: 4.5, handle: "first_drinker" }),
            makeSummaryDrop({
              priceGbp: 4.6,
              handle: "@First_Drinker", // normalises to the same handle
              createdAt: "2026-05-31T10:00:00.000Z",
            }),
          ],
        ],
      ]),
      NOW,
    );
    expect(defined(merged).latestContributorPrice).toBeNull();
    expect(defined(merged).cheapestPrice).toBe(defined(venue).cheapestPrice);
  });

  it("a second report outside the 30-day window does not corroborate", () => {
    const venue = plainVenue();
    const [merged] = mergeVenueDrops(
      [defined(venue)],
      new Map([
        [
          defined(venue).id,
          [
            makeSummaryDrop({ priceGbp: 4.5, handle: "first_drinker" }),
            makeSummaryDrop({
              priceGbp: 4.5,
              handle: "second_drinker",
              createdAt: "2026-04-01T10:00:00.000Z", // 62 days before NOW
            }),
          ],
        ],
      ]),
      NOW,
    );
    expect(defined(merged).latestContributorPrice).toBeNull();
  });

  it("demo seeds are display-only: they never move prices or hasStory", () => {
    const venue = plainVenue();
    const [merged] = mergeVenueDrops(
      [defined(venue)],
      new Map([
        [
          defined(venue).id,
          [
            makeSummaryDrop({
              provenance: "demo",
              priceGbp: 1.0,
              passedDownNote: "A seeded story that must not count.",
            }),
          ],
        ],
      ]),
      NOW,
    );
    expect(defined(merged).hasStory).toBe(false);
    expect(defined(merged).cheapestPrice).toBe(defined(venue).cheapestPrice);
    expect(merged).toEqual(venue);
  });

  it("a corroborated drop priced above a baseline that shows no evidence supersedes it (#3550)", () => {
    const venue = plainVenue();
    expect(venue.cheapestPrice).toBe(6);
    expect(venue.cheapestPint).toBe("Lager");
    const [merged] = mergeVenueDrops(
      [venue],
      new Map([
        [
          venue.id,
          [
            makeSummaryDrop({
              drink: "Guinness",
              priceGbp: 7.5,
              handle: "first_drinker",
              authorityKey: "venue-authority-a",
            }),
            makeSummaryDrop({
              drink: "Guinness",
              priceGbp: 7.5,
              handle: "second_drinker",
              authorityKey: "venue-authority-b",
              createdAt: "2026-05-31T10:00:00.000Z",
            }),
          ],
        ],
      ]),
      NOW,
    );

    expect(defined(merged).cheapestPrice).toBe(7.5);
    expect(defined(merged).cheapestPint).toBe("Guinness");
    expect(defined(merged).latestContributorPrice).toBe(7.5);
  });

  it("a cheapest corroborated drop that names no drink leaves the label blank, never the baseline drink", () => {
    const venue = plainVenue();
    const [merged] = mergeVenueDrops(
      [venue],
      new Map([[venue.id, corroboratedPair(4.5).map((drop) => ({ ...drop, drink: "" }))]]),
      NOW,
    );

    expect(defined(merged).cheapestPrice).toBe(4.5);
    expect(defined(merged).cheapestPint).toBe("");
    expect(defined(merged).latestContributorPrice).toBe(4.5);
  });

  describe("corroboratedPriceDrop", () => {
    it("does not treat two self-asserted handles as independent price authority", () => {
      const drops = [
        makeSummaryDrop({ priceGbp: 4.5, handle: "invented_one" }),
        makeSummaryDrop({ priceGbp: 4.5, handle: "invented_two" }),
      ];

      expect(corroboratedPriceDrop(drops)).toBeNull();
    });
  });

  // The second, weaker read beside the corroboration gate (issue #1426). It is
  // what lets a sheet show one drinker's figure; it never reaches a band, a
  // bucket or a pin figure.
  describe("provisionalPriceDrop", () => {
    it("refuses demo seeds and note-only drops, and keeps an old report", () => {
      expect(
        provisionalPriceDrop([makeSummaryDrop({ provenance: "demo", priceGbp: 4.5 })], NOW),
      ).toBeNull();
      expect(
        provisionalPriceDrop([makeSummaryDrop({ passedDownNote: "Grandad's local." })], NOW),
      ).toBeNull();
      expect(
        provisionalPriceDrop(
          [makeSummaryDrop({ priceGbp: 4.5, createdAt: "2026-01-01T00:00:00.000Z" })],
          NOW,
        ),
      ).not.toBeNull();
    });
  });
});

describe("crawlSummary", () => {
  it("total sums cheapest prices", () => {
    const venues = groupVenuePrices([
      makeRow({ address: "A", latitude: 51.5, longitude: -0.1, price_gbp: 5 }),
      makeRow({ address: "B", latitude: 51.6, longitude: -0.2, price_gbp: 6 }),
    ]);
    expect(crawlSummary(venues).total).toBe(11);
  });
});
