import { readFile } from "node:fs/promises";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  buildDrinkBrandLanding,
  drinkBrandCandidateForVenue,
  findDrinkBrandLandingBrand,
} from "@/lib/drinkBrandLanding";
import {
  pricedLandingAreaMapCta,
  pricedLandingMapArrivalRow,
  pricedLandingMapHref,
  type PricedLandingRow,
} from "@/lib/pricedLanding";
import {
  loadMapSelectableVenueIds,
  resetMapEagerVenueIndexForTests,
} from "@/lib/mapEagerVenueIndex.server";
import { beerPagePints } from "@/lib/beerPagePints";
import { groupVenuePrices, type Venue, type VenuePrice } from "@/lib/venues";

const DATASET_FILE = path.join(
  process.cwd(),
  "public",
  "data",
  "pint_prices_app_dataset.json",
);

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
    pub_url: "https://www.pint-prices.com/pub/exact",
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

function venue(
  id: string,
  rows: VenuePrice[],
  overrides: Partial<Venue> = {},
): Venue {
  return {
    id,
    name: id,
    address: "1 Test Street",
    latitude: 51.5,
    longitude: -0.1,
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

describe("governed drink brand landings", () => {

  it("keeps only valid pub rows and binds one cheapest exact row per pub", () => {
    const model = buildDrinkBrandLanding("guinness", [
        venue("non-pub", [priceRow()], { kind: "bar" }),
        venue("invalid", [
          priceRow({ app_price_id: "invalid-null", price_gbp: null }),
          priceRow({ app_price_id: "invalid-zero", price_gbp: 0 }),
          priceRow({ app_price_id: "invalid-negative", price_gbp: -1 }),
          priceRow({ app_price_id: "invalid-nan", price_gbp: Number.NaN }),
        ]),
        venue("wrong-brand", [priceRow({ pint_name: "Amstel" })]),
        venue("alpha-a", [
          priceRow({
            app_price_id: "alpha-expensive",
            pint_name: "Guinness Extra",
            price_gbp: 6,
          }),
          priceRow({
            app_price_id: "alpha-cheap",
            pint_name: "Guinness Draught",
            price_gbp: 4,
          }),
        ]),
        venue("publisher-missing", [
          priceRow({ app_price_id: "missing-source", price_gbp: 4.25, pub_url: "" }),
        ]),
        ...Array.from({ length: 18 }, (_, index) =>
          venue(`filler-${index}`, [
            priceRow({
              app_price_id: `filler-price-${index}`,
              pub_name: `Filler ${index}`,
              price_gbp: 10 + index,
            }),
          ]),
        ),
      ]);

    expect(model?.rows.slice(0, 2).map((row) => row.venueId)).toEqual([
      "alpha-a",
      "publisher-missing",
    ]);
    expect(model?.rows[0]).toMatchObject({
      rank: 1,
      venueId: "alpha-a",
      venueName: "alpha-a",
      borough: "Camden",
      pintName: "Guinness Draught",
      priceGbp: 4,
      publisher: {
        label: "Pint Prices",
        url: "https://www.pint-prices.com/pub/exact",
      },
    });
    expect(model?.rows[1]?.publisher).toBeNull();
    expect(model?.totalPricedVenues).toBe(20);
    // The fixture rows record no read, so the page names no collection day
    // rather than borrowing the dataset stamp.
    expect(model?.collectedAt).toBeNull();
  });

  it.each([
    ["peroni", "Peroni GF"],
    ["coors", "Coors Light 4.2%"],
    ["leffe-blonde", "Leffe"],
    ["guinness", "Guinness Foreign Extra Stout"],
  ])("does not price %s from a different or ambiguous menu entry", (id, pint_name) => {
    const pub = venue("other", [priceRow({ pint_name })]);
    expect(drinkBrandCandidateForVenue(pub, findDrinkBrandLandingBrand(id)!)).toBeNull();
  });

  it("uses the newest price a pub's own page prints, not an older cheaper one", () => {
    const brand = findDrinkBrandLandingBrand("guinness")!;
    const pub = venue("updated", [priceRow({ price_gbp: 3.09, scraped_at_values: "2026-07-03T11:15:56.000Z" })]);
    const beerPints = beerPagePints(pub, [{
      venueKey: pub.id, drinkName: "Guinness", category: "beer", servingSize: "pint", priceGbp: 3.8,
      observedAt: "2026-11-19T22:08:25.643Z", lane: "publisher",
      source: { label: "Pub menu", url: "https://example.com/menu", licence: "Published menu price facts" },
    }]);
    expect(drinkBrandCandidateForVenue({ ...pub, beerPints }, brand)).toMatchObject({
      priceGbp: 3.8, observedAt: "2026-11-19T22:08:25.643Z", publisher: { label: "Pub menu", url: "https://example.com/menu" },
    });

    const listed = beerPagePints(pub, [], [{
      venueId: pub.id, name: "Updated", category: "beer", drinkLabel: "Guinness", servingSize: "Pint", priceGbp: 4.22,
      observedAt: "2026-12-01T12:30:05.895Z", lane: "listing-site", standing: "listed", basis: null, sampleSize: null,
      publisher: "Order menu", sourceUrl: "https://example.com/order",
    }]);
    expect(drinkBrandCandidateForVenue({ ...pub, beerPints: listed }, brand)?.priceGbp).toBe(4.22);

    const update = {
      venueKey: pub.id, category: "beer", servingSize: "", priceGbp: 2.5,
      observedAt: "2026-12-10T10:00:00.000Z", lane: "publisher",
      source: { label: "Pub menu", url: "https://example.com/menu", licence: "Published menu price facts" },
    } as const;
    const unusable = beerPagePints(pub, [
      { ...update, drinkName: "Guinness", menuOnly: true },
      { ...update, drinkName: "Guinness Zero", servingSize: "pint" },
    ]);
    expect(drinkBrandCandidateForVenue({ ...pub, beerPints: unusable }, brand)).toBeNull();
  });
});

describe("priced landing map arrivals", () => {
  function row(venueId: string, rank: number, priceGbp: number): PricedLandingRow {
    return {
      rank,
      venueId,
      venueName: `Pub ${rank}`,
      borough: "Camden",
      pintName: "Guinness",
      priceGbp,
      publisher: null,
    };
  }

  const rows = [row("outer-1", 1, 3.09), row("core-1", 2, 3.5), row("core-2", 3, 4)];

  it("takes the cheapest row the map can open, not always rank 1", () => {
    expect(
      pricedLandingMapArrivalRow(rows, new Set(["core-1", "core-2"]))?.venueId,
    ).toBe("core-1");
  });

  it("names no pub when the eligibility read could not answer", () => {
    // Null is "we could not tell", never "nothing is selectable".
    expect(pricedLandingMapArrivalRow(rows, null)).toBeNull();
  });

  it("drops sel rather than naming a pub the map would discard", () => {
    expect(pricedLandingMapHref({ brandSlug: "guinness", log: true })).toBe(
      "/map?brand=guinness&log=1",
    );
    expect(
      pricedLandingMapHref({ brandSlug: "guinness", venueId: null, log: true }),
    ).not.toContain("sel=");
  });

  it("pairs the area arrival words with the link the map will actually open", () => {
    const first = rows[0]!;

    expect(
      pricedLandingAreaMapCta({
        brandSlug: "guinness",
        brandLabel: "Guinness",
        areaName: "Clapham",
        row: first,
        selectable: new Set([first.venueId]),
      }),
    ).toEqual({
      href: "/map?sel=outer-1&brand=guinness",
      label: "Open the cheapest Clapham pint on the map",
    });
    expect(
      pricedLandingAreaMapCta({
        brandSlug: "guinness",
        brandLabel: "Guinness",
        areaName: "Clapham",
        row: first,
        selectable: new Set<string>(),
      }),
    ).toEqual({
      href: "/map?brand=guinness",
      label: "Find Guinness on the map",
    });
  });

  it("reads the map's eager shard so eligibility is never a hardcoded list", async () => {
    resetMapEagerVenueIndexForTests();
    const selectable = await loadMapSelectableVenueIds();

    expect(selectable).not.toBeNull();
    expect(selectable!.size).toBeGreaterThan(0);

    const landing = buildDrinkBrandLanding(
      "guinness",
      groupVenuePrices(
        JSON.parse(await readFile(DATASET_FILE, "utf8")) as VenuePrice[],
      ),
    );
    const arrival = pricedLandingMapArrivalRow(landing!.rows, selectable);

    expect(arrival).not.toBeNull();
    expect(selectable!.has(arrival!.venueId)).toBe(true);
  });
});
