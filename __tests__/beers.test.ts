import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";

import { defined } from "@/__tests__/helpers/defined";
import { BEERS, favoritePintPriceEvidence, normalizeBeer, priceForBeer } from "@/lib/beers";
import { mergePriceUpdates } from "@/lib/priceUpdates";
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

  it("does not resolve a different beer that shares the name", () => {
    expect(normalizeBeer("BEAVERTOWN GAMMA RAY")).toBeNull();
    expect(normalizeBeer("Budweiser Budvar")).toBeNull();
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

  it("selects the cheapest pint whatever its day, retaining its publisher and day", () => {
    const venue = makeVenue([
      makeRow({ pint_name: "Guinness", price_gbp: 6, scraped_at_values: "2026-11-01" }),
      makeRow({
        pint_name: "Guinness", price_gbp: 4,
        scraped_at_values: "2026-01-01", pub_url: "https://pint-prices.com/pub/test-arms",
      }),
    ]);
    expect(priceForBeer(venue, "guinness")).toBe(4);
    expect(favoritePintPriceEvidence(venue, "guinness")).toEqual({
      priceGbp: 4,
      publisher: { label: "Pint Prices", url: "https://pint-prices.com/pub/test-arms" },
      observedAt: "2026-01-01T00:00:00.000Z",
    });
  });

  it("keeps a listing however old it is", () => {
    const venue = makeVenue([
      makeRow({ pint_name: "Guinness", price_gbp: 5, scraped_at_values: "2026-06-01" }),
    ]);
    vi.setSystemTime(new Date("2026-11-28T00:00:00.000Z"));
    expect(priceForBeer(venue, "guinness")).toBe(5);
    vi.setSystemTime(new Date("2029-11-28T00:00:00.000Z"));
    expect(priceForBeer(venue, "guinness")).toBe(5);
    expect(favoritePintPriceEvidence(venue, "guinness")?.priceGbp).toBe(5);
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

  it("keeps the venue's own priced row ahead of flat evidence and does not replace a different drink", () => {
    const venue = {
      ...makeVenue([makeRow({ pint_name: "Guinness", price_gbp: 5, scraped_at_values: "2026-01-01" })]),
      cheapestPrice: 4.2, cheapestPint: "Guinness", priceSource: "Guinndex", priceObservedAt: "2026-10-01",
    };
    expect(priceForBeer(venue, "guinness")).toBe(5);
    expect(favoritePintPriceEvidence(venue, "guinness")?.priceGbp).toBe(5);
    venue.prices = [makeRow({ pint_name: "Peroni", price_gbp: 5 })];
    expect(priceForBeer(venue, "guinness")).toBeNull();
    expect(favoritePintPriceEvidence(venue, "guinness")).toBeNull();
  });

  it("keeps a matching corroborated pint when detailed listings load", () => {
    const pin = slimVenueToPin({
      id: "venue-test-arms", name: "The Test Arms", lat: 51.5, lng: -0.1,
      borough: "Camden", cheapestPrice: 4.2, cheapestPint: "Guinness", measure: "pint",
      priceSource: "Guinndex", priceObservedAt: "2026-10-01",
    });
    const detail = { ...pin, prices: [makeRow({
      pint_name: "Guinness", price_gbp: 4.2, scraped_at_values: "2026-10-01",
    })] };
    const drops: SummaryDrop[] = ["drinker-one", "drinker-two"].map((authorityKey) => ({
      drink: "Guinness", priceGbp: 3.5, measure: "pint", passedDownNote: "", provenance: "contributor",
      createdAt: "2026-11-30T12:00:00.000Z", authorityKey,
    }));
    const [mergedPin, mergedDetail] = mergeVenueDrops([pin, detail], new Map([[pin.id, drops]]));
    const evidence = {
      priceGbp: 3.5,
      publisher: { label: "Corroborated Pint Drop", url: null },
      observedAt: "2026-11-30T12:00:00.000Z",
    };
    expect(favoritePintPriceEvidence(defined(mergedPin), "guinness")).toEqual(evidence);
    expect(favoritePintPriceEvidence(defined(mergedDetail), "guinness")).toEqual(evidence);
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
    const overridden = defined(mergePriceUpdates([venue], [{
      venueKey: pin.id, price: priceGbp,
      source: { label: "Pub menu", url: "https://example.com/menu" },
      observedAt: "2026-11-30T18:00:00.000Z",
    }], (entry) => entry.id)[0]);
    expect(favoritePintPriceEvidence(overridden, "guinness")).toBeNull();
    expect(priceForBeer(overridden, "guinness")).toBeNull();
  });

  it("withholds drinkless sourced overrides without discarding intact price rows", () => {
    const pin = slimVenueToPin({
      id: "venue-new-moon", name: "The New Moon", lat: 51.5, lng: -0.1,
      borough: "Camden", cheapestPrice: 4.2, cheapestPint: "Guinness", measure: "pint",
      priceSource: "Guinndex", priceObservedAt: "2026-10-01",
    });
    const row = makeRow({
      pint_name: "Guinness", price_gbp: 4.2, scraped_at_values: "2026-10-01",
      pub_url: "https://pint-prices.com/pub/new-moon",
    });
    const [overriddenPin, overriddenDetail] = mergePriceUpdates([pin, { ...pin, prices: [row] }], [{
      venueKey: pin.id, price: 3,
      source: { label: "Pub menu", url: "https://example.com/menu" },
      observedAt: "2026-11-30T12:00:00.000Z",
    }], (venue) => venue.id);
    expect(favoritePintPriceEvidence(defined(overriddenPin), "guinness")).toBeNull();
    expect(priceForBeer(defined(overriddenPin), "guinness")).toBeNull();
    expect(favoritePintPriceEvidence(defined(overriddenDetail), "guinness")).toEqual({
      priceGbp: 4.2,
      publisher: { label: "Pint Prices", url: "https://pint-prices.com/pub/new-moon" },
      observedAt: "2026-10-01T00:00:00.000Z",
    });
  });
});
