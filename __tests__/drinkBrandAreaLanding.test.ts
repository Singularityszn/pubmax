import { describe, expect, it } from "vitest";

import {
  DRINK_BRAND_AREA_PUBLICATION_FLOOR,
  buildDrinkBrandAreaLanding,
  listDrinkBrandAreaLandings,
} from "@/lib/drinkBrandAreaLanding";
import { buildDrinkBrandPlaceLanding, drinkBrandPlaceTitle } from "@/lib/drinkBrandPlaceLanding";
import { oldestPintRead } from "@/lib/drinks";
import { DRINK_BRANDS } from "@/lib/drinkBrands";
import { loadPintPriceLandingVenues } from "@/lib/pintPriceLandingDataset.server";
import {
  NIGHT_AREAS,
  getNightArea,
  type NightArea,
} from "@/lib/nightAreas";
import {
  DRINK_BRAND_LANDING_CATALOG,
  DRINK_BRAND_LANDING_PUBLICATION_FLOOR,
  drinkBrandCandidateForVenue,
} from "@/lib/drinkBrandLanding";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import { type Venue, type VenuePrice } from "@/lib/venues";

async function realVenues(): Promise<Venue[]> {
  return loadPintPriceLandingVenues();
}

function priceRow(overrides: Partial<VenuePrice> = {}): VenuePrice {
  return {
    app_price_id: "price-1",
    pub_name: "Test Pub",
    pint_name: "Guinness",
    price_gbp: 4.5,
    price_text: "£4.50",
    address: "1 Test Street",
    latitude: 51.5,
    longitude: -0.1,
    boroughs_visible: "Camden",
    boroughs_raw_embedded_non_anomaly: "Camden",
    boroughs_raw_embedded_site_anomaly: "",
    primary_borough: "Camden",
    rank_visible_borough: "1",
    estimated_average_price_text: "£5.00",
    pub_url: "https://www.pint-prices.com/pub/test-pub",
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
    source_datasets: "pint-prices",
    source_row_count: 1,
    has_visible_borough_row: true,
    has_raw_embedded_map_row: true,
    has_individual_pub_page_row: true,
    is_clean_canonical_app_row: true,
    data_quality_notes: "",
    ...overrides,
  };
}

function venueAt(
  id: string,
  lat: number,
  lng: number,
  rows: VenuePrice[] = [],
  overrides: Partial<Venue> = {},
): Venue {
  return {
    id,
    name: id,
    address: "1 Test Street",
    latitude: lat,
    longitude: lng,
    primaryBorough: "Camden",
    visibleBoroughs: ["Camden"],
    prices: rows,
    cheapestPrice: null,
    cheapestPint: "",
    averagePrice: null,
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
    sourceDatasets: ["pint-prices"],
    curation: {},
    ...overrides,
  } as Venue;
}

function pricedVenue(
  id: string,
  area: NightArea,
  price = 4.5,
  overrides: Partial<VenuePrice> = {},
): Venue {
  return venueAt(
    id,
    area.centre.lat,
    area.centre.lng,
    [
      priceRow({
        app_price_id: `price-${id}`,
        pub_name: id,
        price_gbp: price,
        ...overrides,
      }),
    ],
  );
}

function enoughVenues(
  area: NightArea,
  count: number,
  price = 4.5,
): Venue[] {
  return Array.from({ length: count }, (_, index) =>
    pricedVenue(`${area.slug}-${String(index).padStart(2, "0")}`, area, price + index / 100),
  );
}

/**
 * Pubs outside every Night Area, carrying the same brand.
 *
 * An area page's parent crumb is the brand's own London page, and the area
 * floor (10) is lower than the London floor (20), so a pair only publishes once
 * that parent does. These lift the brand over the London floor without joining
 * the area under test, which keeps each case about the thing it names.
 */
function londonOnlyVenues(
  count: number = DRINK_BRAND_LANDING_PUBLICATION_FLOOR,
): Venue[] {
  return Array.from({ length: count }, (_, index) =>
    venueAt(`london-only-${String(index).padStart(2, "0")}`, 52.48 + index / 500, -1.9, [
      priceRow({
        app_price_id: `london-only-price-${index}`,
        pub_name: `london-only-${index}`,
        price_gbp: 9 + index / 100,
      }),
    ]),
  );
}

describe("governed drink brand by Night Area landings", () => {

  it("names the wider borough when the neighbourhood has a different cheapest pint", () => {
    const area = getNightArea("camden");
    const venues = [
      ...enoughVenues(area, DRINK_BRAND_LANDING_PUBLICATION_FLOOR),
      venueAt("bloomsbury", 51.519, -0.125, [priceRow({ price_gbp: 4 })]),
    ];
    const neighbourhood = buildDrinkBrandAreaLanding("camden", "guinness", venues, [area])!;
    const borough = buildDrinkBrandPlaceLanding("borough", "camden", "guinness", venues)!;
    expect(neighbourhood.rows[0].venueId).not.toBe(borough.rows[0].venueId);
    expect(drinkBrandPlaceTitle(borough)).toBe("Cheapest Guinness pints in the borough of Camden");
    expect(borough.placePhrase).toBe("in the borough of Camden");
  });

  // Prices move by area, not pub by pub, so a pair no longer waits for an
  // area review: the floor and the parent brand page decide it.
  it("publishes an unreviewed area over the floor, with its area estimate", () => {
    const area = getNightArea("barnes");
    expect(area.lastReviewedAt).toBeNull();
    const prices = [4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 6.0, 9.0];
    const venues = [
      ...prices.map((price, index) =>
        pricedVenue(`barnes-${index}`, area, price, {
          scraped_at_values: index === 3 ? "2026-11-09" : "2026-10-01",
        } as Partial<VenuePrice>),
      ),
      ...londonOnlyVenues(),
    ];

    const landing = buildDrinkBrandAreaLanding(area.slug, "guinness", venues, [area]);

    expect(landing?.totalPricedVenues).toBe(prices.length);
    expect(landing?.areaEstimate).toEqual({
      priceGbp: 4.6,
      basis: "area_median",
      sampleSize: prices.length,
      computedAt: "2026-11-09T00:00:00.000Z",
    });
  });

  it("selects one exact cheapest matching brand row without mutating a pub's prices", () => {
    const rows = [
      priceRow({ app_price_id: "expensive", pint_name: "Guinness Extra", price_gbp: 6 }),
      priceRow({ app_price_id: "cheap", pint_name: "Guinness Draught", price_gbp: 4 }),
      priceRow({ app_price_id: "other", pint_name: "Amstel", price_gbp: 3 }),
      priceRow({ app_price_id: "invalid", pint_name: "Guinness", price_gbp: Number.NaN }),
    ];
    const venue = venueAt("exact", 51.46, -0.138, rows);
    const originalRows = [...venue.prices];

    expect(drinkBrandCandidateForVenue(venue, DRINK_BRANDS.beer[0]!)).toMatchObject({ pintName: "Guinness Draught", priceGbp: 4 });
    expect(venue.prices).toEqual(originalRows);
  });

  it("excludes non-pub venues and invalid brand prices from pair coverage", () => {
    const area = getNightArea("clapham");
    const valid = enoughVenues(area, DRINK_BRAND_AREA_PUBLICATION_FLOOR);
    const ignored = [
      pricedVenue("bar", area, 1, { pint_name: "Guinness", app_price_id: "bar-price" }),
      pricedVenue("invalid", area, 1, { pint_name: "Guinness", price_gbp: 0, app_price_id: "invalid-price" }),
    ].map((venue, index) => ({ ...venue, kind: index === 0 ? "bar" : undefined } as Venue));

    const landing = buildDrinkBrandAreaLanding(
      area.slug,
      "guinness",
      [...valid, ...ignored, ...londonOnlyVenues()],
      [area],
    );

    expect(landing?.totalPricedVenues).toBe(DRINK_BRAND_AREA_PUBLICATION_FLOOR);
    expect(landing?.rows.some((row) => row.venueId === "bar")).toBe(false);
    expect(landing?.rows.some((row) => row.venueId === "invalid")).toBe(false);
    expect(isPubVenueKind("bar")).toBe(false);
  });

  it("uses one shared collection date and the exact displayed-row publisher", () => {
    const area = getNightArea("clapham");
    const venues = [
      ...enoughVenues(area, DRINK_BRAND_AREA_PUBLICATION_FLOOR),
      ...londonOnlyVenues(),
    ];
    venues[0]!.prices = [
      priceRow({
        app_price_id: "missing-expensive",
        pub_name: "Conflicting Source",
        pint_name: "Guinness Extra",
        price_gbp: 3.5,
        pub_url: "",
      }),
      priceRow({
        app_price_id: "named-cheapest",
        pub_name: "Conflicting Source",
        pint_name: "Guinness Draught",
        price_gbp: 3,
        pub_url: "https://www.pint-prices.com/pub/named-source",
      }),
    ];
    venues[1]!.prices[0] = priceRow({
      app_price_id: "missing-source",
      pub_name: "Missing Source",
      pint_name: "Guinness Draught",
      price_gbp: 3.1,
      pub_url: "",
    });

    const landing = buildDrinkBrandAreaLanding(area.slug, "guinness", venues, [area]);

    expect(landing).toMatchObject({
      areaSlug: "clapham",
      areaName: "Clapham",
      brandSlug: "guinness",
      brandLabel: "Guinness",
      // The fixture rows record no read, so no collection day is claimed.
      collectedAt: null,
      totalPricedVenues: 10,
    });
    expect(landing?.rows[0]).toMatchObject({
      venueId: venues[0]!.id,
      pintName: "Guinness Draught",
      priceGbp: 3,
      publisher: {
        label: "Pint Prices",
        url: "https://www.pint-prices.com/pub/named-source",
      },
    });
    expect(landing?.rows[1]?.publisher).toBeNull();
  });

  // Derived from the publishing areas and the brand catalogue rather than from
  // today's figures: a dataset refresh, or a pair that drops below the floor,
  // is a legitimate change in which pairs publish and how many pubs each holds.
  it("publishes eligible pairs over the floor, in area then catalogue order", async () => {
    const venues = await realVenues();
    const landings = listDrinkBrandAreaLandings(venues, NIGHT_AREAS);

    expect(landings.length).toBeGreaterThan(0);

    const pairOrder = NIGHT_AREAS.flatMap((area) =>
      DRINK_BRAND_LANDING_CATALOG.map((brand) => `${area.slug}/${brand.id}`),
    );
    const published = landings.map(
      (landing) => `${landing.areaSlug}/${landing.brandSlug}`,
    );

    expect(published).toEqual(pairOrder.filter((pair) => published.includes(pair)));

    for (const landing of landings) {
      expect(landing.totalPricedVenues).toBeGreaterThanOrEqual(
        DRINK_BRAND_AREA_PUBLICATION_FLOOR,
      );
      expect(landing.collectedAt).toBe(
        oldestPintRead(landing.rows.map((row) => row.observedAt)),
      );
    }

    // A pair the list withheld is one the dataset cannot carry, never one this
    // ordering dropped.
    for (const pair of pairOrder) {
      if (published.includes(pair)) continue;
      const [areaSlug, brandSlug] = pair.split("/");
      expect(
        buildDrinkBrandAreaLanding(areaSlug!, brandSlug!, venues, NIGHT_AREAS),
      ).toBeNull();
    }
  });
});
