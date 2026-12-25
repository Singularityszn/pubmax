import { describe, expect, it } from "vitest";

import type { DrinkPriceUpdate } from "@/lib/drinkPriceUpdates";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import {
  drinkLabelMatchesSubtype,
  observedSubtypePricesForVenue,
} from "@/lib/drinkSubtypeObservedPrice";
import { drinkSubtypeFromText } from "@/lib/drinkSubtypes";
import type { Venue, VenuePrice } from "@/lib/venues";

function makePrice(pint_name: string, price_gbp: number): VenuePrice {
  return {
    app_price_id: `id-${pint_name}`,
    pub_name: "Test Pub",
    pint_name,
    price_gbp,
    price_text: `£${price_gbp.toFixed(2)}`,
    address: "1 Test St",
    latitude: 51.5,
    longitude: -0.1,
    boroughs_visible: "Camden",
    boroughs_raw_embedded_non_anomaly: "",
    boroughs_raw_embedded_site_anomaly: "",
    primary_borough: "Camden",
    rank_visible_borough: "1",
    estimated_average_price_text: "",
    pub_url: "https://example.com/menu",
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
    has_visible_borough_row: true,
    has_raw_embedded_map_row: false,
    has_individual_pub_page_row: false,
    is_clean_canonical_app_row: true,
    data_quality_notes: "",
  };
}

function makeVenue(prices: VenuePrice[]): Venue {
  return {
    id: "venue-test-1",
    name: "Test Pub",
    address: "1 Test St",
    latitude: 51.5,
    longitude: -0.1,
    primaryBorough: "Camden",
    visibleBoroughs: ["Camden"],
    prices,
    cheapestPrice: prices[0]?.price_gbp ?? null,
    cheapestPint: prices[0]?.pint_name ?? "",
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
    sourceDatasets: [],
    curation: {},
    kind: "pub",
  } as Venue;
}

describe("soft-drink subtype classifiers", () => {
  it("maps Coke Zero, Diet Coke and still water labels", () => {
    expect(drinkSubtypeFromText("Coke Zero", "soft-drink")?.id).toBe("soft-drink-coke-zero");
    expect(drinkSubtypeFromText("Diet Coke", "soft-drink")?.id).toBe("soft-drink-diet-coke");
    expect(drinkSubtypeFromText("Pepsi Max", "soft-drink")?.id).toBe("soft-drink-pepsi-max");
    expect(drinkSubtypeFromText("Diet Pepsi", "soft-drink")?.id).toBe("soft-drink-diet-pepsi");
    expect(drinkSubtypeFromText("Still water", "soft-drink")?.id).toBe("soft-drink-still-water");
  });

  it("does not treat tap water as a priced still-water product", () => {
    expect(drinkSubtypeFromText("Tap water", "soft-drink")).toBeNull();
  });

  it("does not treat regular Coke as Coke Zero", () => {
    expect(drinkLabelMatchesSubtype("Coca-Cola", { id: "soft-drink-coke-zero", category: "soft-drink", label: "", longLabel: "", tokens: [] })).toBe(false);
    expect(drinkSubtypeFromText("Coca-Cola", "soft-drink")).not.toBe(
      drinkSubtypeFromText("Coke Zero", "soft-drink"),
    );
  });
});

function observed(...args: Parameters<typeof observedSubtypePricesForVenue>) {
  return observedSubtypePricesForVenue(...args).map((row) => row.observed);
}

function priced(...args: Parameters<typeof observedSubtypePricesForVenue>) {
  return observed(...args).map((row) => [row.drinkLabel, row.priceGbp]);
}

describe("observedSubtypePricesForVenue", () => {
  it("returns nothing when no matching label exists", () => {
    const venue = makeVenue([makePrice("Guinness", 5.2)]);
    expect(observed(venue, "soft-drink-coke-zero")).toEqual([]);
  });

  it("keeps every matching row with its own observation date", () => {
    const venue = makeVenue([
      { ...makePrice("Coke Zero", 3.2), scraped_at_values: "2026-07-03T23:10:47+00:00" },
      makePrice("Diet Coke", 2.9),
    ]);
    // Dated by the day its own row was read, never the dataset's collection day.
    expect(observed(venue, "soft-drink-coke-zero")).toMatchObject([
      { priceGbp: 3.2, observedAt: "2026-07-03T23:10:47.000Z" },
    ]);
    expect(
      observed(makeVenue([makePrice("Coke Zero", 3.2)]), "soft-drink-coke-zero"),
    ).toMatchObject([{ observedAt: "" }]);

    const update: DrinkPriceUpdate = {
      venueKey: "test pub|1 test st|51.50000|-0.10000",
      drinkName: "Coke Zero",
      category: "soft-drink",
      priceGbp: 2.5,
      source: { label: "menu", url: "https://example.com/drinks", licence: "test" },
      observedAt: "2024-06-01T12:00:00.000Z",
      lane: "publisher",
    };
    expect(observed(venue, "soft-drink-coke-zero", [update])).toMatchObject([
      { priceGbp: 3.2 },
      { priceGbp: 2.5, observedAt: "2024-06-01T12:00:00.000Z" },
    ]);
  });

  it("never uses a Diet Coke price for Coke Zero", () => {
    const venue = makeVenue([makePrice("Diet Coke", 2.1)]);
    expect(observed(venue, "soft-drink-coke-zero")).toEqual([]);
  });

  it("prices the Lucia family from Coke Zero and Diet Coke only, never Pepsi", () => {
    const venue = makeVenue([
      makePrice("Pepsi Max", 1.9),
      makePrice("Coke Zero", 3.1),
      makePrice("Diet Coke", 2.8),
    ]);
    expect(priced(venue, "soft-drink-lucia-special")).toEqual([
      ["Coke Zero", 3.1],
      ["Diet Coke", 2.8],
    ]);
  });

  it("prices the zero-sugar cola family from each member, with its printed name", () => {
    const venue = makeVenue([
      makePrice("Coke Zero", 3.1),
      makePrice("Pepsi Max", 2.4),
      makePrice("Diet Pepsi", 2.7),
      makePrice("Still water", 1.5),
    ]);
    expect(priced(venue, "soft-drink-zero-sugar-cola")).toEqual([
      ["Coke Zero", 3.1],
      ["Pepsi Max", 2.4],
      ["Diet Pepsi", 2.7],
    ]);
    expect(priced(venue, "soft-drink-still-water")).toEqual([["Still water", 1.5]]);
  });
});

describe("UK price bundle lane", () => {
  function bundleRow(overrides: Partial<UkPriceBundleRow> = {}): UkPriceBundleRow {
    return {
      venueId: "venue-test-1",
      name: "Test Pub",
      category: "soft-drink",
      priceGbp: 2.4,
      lane: "site-harvest",
      standing: "listed",
      sourceUrl: "https://testpub.example/drinks",
      publisher: "testpub.example",
      observedAt: "2026-09-04T13:40:04.870Z",
      basis: null,
      sampleSize: null,
      drinkLabel: "Coca-Cola Zero Sugar",
      drinkSubtype: "soft-drink-coke-zero",
      ...overrides,
    };
  }

  it("reads a listed site-harvest row with its page, its day and its printed name", () => {
    const venue = makeVenue([makePrice("Guinness", 5)]);
    expect(observed(venue, "soft-drink-lucia-special", [], [bundleRow()])).toEqual([{
      drinkLabel: "Coca-Cola Zero Sugar",
      priceGbp: 2.4,
      observedAt: "2026-09-04T13:40:04.870Z",
      publisher: { label: "testpub.example", url: "https://testpub.example/drinks" },
      lane: "site-harvest",
    }]);
  });

  it("never prices a pub from an estimate, a duplicated update row or an unlabelled row", () => {
    const venue = makeVenue([makePrice("Guinness", 5)]);
    const refused = [
      bundleRow({ lane: "estimate", standing: "estimate", sourceUrl: null, basis: "b", sampleSize: 5 }),
      bundleRow({ lane: "drink-price-update" }),
      bundleRow({ drinkLabel: undefined, drinkSubtype: undefined }),
      bundleRow({ drinkLabel: "Pepsi Max", drinkSubtype: "soft-drink-pepsi-max" }),
    ];
    expect(observed(venue, "soft-drink-lucia-special", [], refused)).toEqual([]);
  });

});
