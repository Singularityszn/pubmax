import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";

import { BEERS, favoritePintPriceEvidence, normalizeBeer, priceForBeer } from "@/lib/beers";
import { slimVenueToPin } from "@/lib/slimPins";
import type { Venue, VenuePrice } from "@/lib/venues";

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
    phone_number: "",
    email: "",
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

describe("BEERS catalog ABV", () => {
  it("records typical UK ABV for Guinness", () => {
    const guinness = BEERS.find((b) => b.id === "guinness");
    expect(guinness?.abv).toBe(4.2);
  });

  it("sets ABV on every catalog beer", () => {
    for (const beer of BEERS) {
      expect(typeof beer.abv).toBe("number");
      expect(beer.abv).toBeGreaterThan(0);
    }
  });
});

describe("normalizeBeer", () => {
  it("maps case/whitespace variants of Guinness to one id", () => {
    expect(normalizeBeer("GUINNESS")).toBe("guinness");
    expect(normalizeBeer("Guinness")).toBe("guinness");
    expect(normalizeBeer("  guinness  ")).toBe("guinness");
  });

  it("resolves Beavertown Neck Oil via alias", () => {
    expect(normalizeBeer("BEAVERTOWN NECK OIL")).toBe("neck-oil");
  });

  it("returns null for a non-matching string", () => {
    expect(normalizeBeer("Fizzy Sock Juice")).toBeNull();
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

  it("returns null when the venue serves no matching beer", () => {
    const venue = makeVenue([makeRow({ pint_name: "Peroni", price_gbp: 5.2 })]);
    expect(priceForBeer(venue, "guinness")).toBeNull();
  });

  it("selects current evidence before the minimum, retaining its publisher and day", () => {
    const venue = makeVenue([
      makeRow({ pint_name: "Guinness", price_gbp: 4, scraped_at_values: "2026-01-01" }),
      makeRow({
        pint_name: "Guinness", price_gbp: 6,
        scraped_at_values: "2026-11-01", pub_url: "https://pint-prices.com/pub/test-arms",
      }),
    ]);
    expect(priceForBeer(venue, "guinness")).toBe(6);
    expect(favoritePintPriceEvidence(venue, "guinness")).toEqual({
      priceGbp: 6,
      publisher: { label: "Pint Prices", url: "https://pint-prices.com/pub/test-arms" },
      observedAt: "2026-11-01T00:00:00.000Z",
    });
  });

  it("keeps a listing at 180 days and excludes it immediately afterwards", () => {
    vi.setSystemTime(new Date("2026-11-28T00:00:00.000Z"));
    const venue = makeVenue([
      makeRow({ pint_name: "Guinness", price_gbp: 5, scraped_at_values: "2026-06-01" }),
    ]);
    expect(priceForBeer(venue, "guinness")).toBe(5);
    vi.setSystemTime(new Date("2026-11-28T00:00:00.001Z"));
    expect(priceForBeer(venue, "guinness")).toBeNull();
    expect(favoritePintPriceEvidence(venue, "guinness")).toBeNull();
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
      { priceObservedAt: "2026-01-01" },
      { cheapestPrice: null },
      { cheapestPrice: Number.NaN },
      { cheapestPrice: 0 },
    ]) {
      expect(priceForBeer({ ...pin, ...overrides }, "guinness")).toBeNull();
      expect(favoritePintPriceEvidence({ ...pin, ...overrides }, "guinness")).toBeNull();
    }
  });

  it("does not use flat evidence to replace refused or different priced rows", () => {
    const venue = {
      ...makeVenue([makeRow({ pint_name: "Guinness", price_gbp: 5, scraped_at_values: "2026-01-01" })]),
      cheapestPrice: 4.2, cheapestPint: "Guinness", priceSource: "Guinndex", priceObservedAt: "2026-10-01",
    };
    expect(priceForBeer(venue, "guinness")).toBeNull();
    expect(favoritePintPriceEvidence(venue, "guinness")).toBeNull();
    venue.prices = [makeRow({ pint_name: "Peroni", price_gbp: 5 })];
    expect(priceForBeer(venue, "guinness")).toBeNull();
    expect(favoritePintPriceEvidence(venue, "guinness")).toBeNull();
  });
});
