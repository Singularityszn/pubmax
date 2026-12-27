import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";

import { defined } from "@/__tests__/helpers/defined";
import { favoritePintPriceEvidence, normalizeBeer, priceForBeer } from "@/lib/beers";
import { slimVenueToPin } from "@/lib/slimPins";
import { mergeVenueDrops, type SummaryDrop, type Venue, type VenuePrice } from "@/lib/venues";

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
    has_visible_borough_row: true,
    has_raw_embedded_map_row: false,
    has_individual_pub_page_row: false,
    is_clean_canonical_app_row: true,
    data_quality_notes: "",
    ...overrides,
  };
}

function makeVenue(prices: VenuePrice[]): Venue {
  return { prices } as unknown as Venue;
}

describe("normalizeBeer", () => {
  it("does not resolve a different beer that shares the name", () => {
    expect(normalizeBeer("BEAVERTOWN GAMMA RAY")).toBeNull();
    expect(normalizeBeer("Budweiser Budvar")).toBeNull();
  });
});

describe("priceForBeer", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T00:00:00.000Z"));
  });

  afterEach(() => vi.useRealTimers());

  it("picks the minimum matching pint price", () => {
    const venue = makeVenue([
      makeRow({ pint_name: "Guinness", price_gbp: 6.4 }),
      makeRow({ pint_name: "GUINNESS DRAUGHT", price_gbp: 5.9 }),
      makeRow({ pint_name: "Guinness", measure: "half", price_gbp: 3.1 }),
      makeRow({ pint_name: "Peroni", price_gbp: 5.2 }),
    ]);
    expect(priceForBeer(venue, "guinness")).toBe(5.9);
  });

  it("does not undercut a pub's own pint with the borough map price", () => {
    const map = makeRow({ pint_name: "Carling", price_gbp: 3.99, has_raw_embedded_map_row: true });
    const pub = makeRow({ pint_name: "Carling", price_gbp: 4.72, has_individual_pub_page_row: true });
    expect(priceForBeer(makeVenue([map, pub]), "carling")).toBe(4.72);
    expect(priceForBeer(makeVenue([map]), "carling")).toBeNull();
    const older = { ...pub, price_gbp: 4.10, scraped_at_values: "2026-10-01" };
    const latest = { ...pub, scraped_at_values: "2026-11-09" };
    expect(priceForBeer(makeVenue([older, latest]), "carling")).toBe(4.72);
  });

  it("reads the selected pint's flat evidence before detail hydration", () => {
    const pin = slimVenueToPin({
      id: "venue-new-moon", name: "The New Moon", lat: 51.5, lng: -0.1,
      borough: "Camden", cheapestPrice: 4.2, cheapestPint: "Guinness", measure: "pint",
      priceSource: "Guinndex", priceObservedAt: "2026-10-01",
    });
    expect(priceForBeer(pin, "guinness")).toBe(4.2);
    expect(favoritePintPriceEvidence(pin, "guinness")).toEqual({
      priceGbp: 4.2, publisher: { label: "Guinndex", url: null }, observedAt: "2026-10-01",
    });
    expect(priceForBeer(pin, "peroni")).toBeNull();
    expect(favoritePintPriceEvidence(pin, "peroni")).toBeNull();
    for (const overrides of [
      { measure: "half" },
      { cheapestPint: "Guinness 330ml bottle" },
      { cheapestPrice: null },
      { cheapestPrice: Number.NaN },
      { cheapestPrice: 0 },
    ]) {
      expect(priceForBeer({ ...pin, ...overrides }, "guinness")).toBeNull();
      expect(favoritePintPriceEvidence({ ...pin, ...overrides }, "guinness")).toBeNull();
    }
  });

  it.each([
    { drink: "Guinness", priceGbp: 3.5, measure: "pint", expected: "drop" },
    { drink: "Guinness", priceGbp: 4.2, measure: "pint", expected: "drop" },
    { drink: "Guinness", priceGbp: 5, measure: "pint", expected: "listing" },
    { drink: "Peroni", priceGbp: 3.5, measure: "pint", expected: "unavailable" },
    { drink: "Peroni", priceGbp: 4.2, measure: "pint", expected: "unavailable" },
    { drink: "Peroni", priceGbp: 5, measure: "pint", expected: "listing" },
    { drink: "Guinness", priceGbp: 3.5, measure: "half", expected: "drop" },
  ])("keeps $drink at £$priceGbp paired with its own evidence over a $measure listing", ({ drink, priceGbp, measure, expected }) => {
    const pin = slimVenueToPin({
      id: "venue-new-moon", name: "The New Moon", lat: 51.5, lng: -0.1,
      borough: "Camden", cheapestPrice: 4.2, cheapestPint: "Guinness", measure,
      priceSource: "Guinndex", priceObservedAt: "2026-10-01",
    });
    const drops: SummaryDrop[] = ["drinker-one", "drinker-two"].map((authorityKey) => ({
      drink, priceGbp, measure: "pint", passedDownNote: "", provenance: "contributor",
      createdAt: "2026-11-30T12:00:00.000Z", authorityKey,
    }));
    const venue = defined(mergeVenueDrops([pin], new Map([[pin.id, drops]]))[0]);
    const evidence = expected === "unavailable" ? null : expected === "drop" ? {
      priceGbp,
      publisher: { label: "Corroborated Pint Drop", url: null },
      observedAt: "2026-11-30T12:00:00.000Z",
    } : {
      priceGbp: 4.2,
      publisher: { label: "Guinndex", url: null },
      observedAt: "2026-10-01",
    };
    expect(favoritePintPriceEvidence(venue, "guinness")).toEqual(evidence);
    expect(priceForBeer(venue, "guinness")).toBe(evidence?.priceGbp ?? null);
    const overridden = {
      ...venue, cheapestPrice: priceGbp,
      sourcedPrice: { provenance: "sourced" as const, sourceLabel: "Pub menu", sourceUrl: "https://example.com/menu", observedAt: "2026-11-30T18:00:00.000Z" },
    };
    expect(favoritePintPriceEvidence(overridden, "guinness")).toBeNull();
    expect(priceForBeer(overridden, "guinness")).toBeNull();
  });
});
