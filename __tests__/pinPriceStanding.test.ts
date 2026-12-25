// The pin's half of the standing contract: what an estimate may put on the map,
// and every lane it may not reach.

import { describe, expect, it } from "vitest";

import { pubsToGeoJSON } from "@/lib/mapGeoJson";
import type { VenueSignal } from "@/lib/venueSignal";
import { priceStandingFor, type PriceStandingDecision } from "@/lib/priceTier";
import type { Venue } from "@/lib/venues";
import { defined } from "@/__tests__/helpers/defined";

function makeVenue(overrides: Partial<Venue> = {}): Venue {
  return {
    id: "venue-1",
    name: "The Test Arms",
    address: "Somewhere",
    latitude: 51.5,
    longitude: -0.1,
    primaryBorough: "Southwark",
    visibleBoroughs: [],
    prices: [],
    cheapestPrice: null,
    cheapestPint: "",
    averagePrice: null,
    hasStory: false,
    latestContributorPrice: null,
    latestContributorAt: null,
    amenities: {
      food: false, cocktails: false, beerGarden: false, liveSports: false,
      liveMusic: false, pubQuiz: false, darts: false, pool: false,
      happyHour: false, karaoke: false, nonAlcoholic: false,
    },
    website: "",
    bookingLink: "",
    imageUrl: "",
    description: "",
    dataQualityNotes: [],
    sourceDatasets: [],
    curation: {},
    ...overrides,
  } as Venue;
}

const estimateDecision = (priceGbp: number): PriceStandingDecision =>
  priceStandingFor(
    { estimate: { priceGbp, basis: "regional_baseline", sampleSize: 40, computedAt: "2026-09-01T00:00:00.000Z" } },
  );

const signals = new Map<string, VenueSignal>();
const build = (venues: Venue[], standings: Map<string, PriceStandingDecision> | null) =>
  pubsToGeoJSON(venues, signals, null, null, null, null, null, standings).features;

describe("a pin's price standing", () => {
  it("prints a modelled figure as est. on a pub that has no price of its own", () => {
    const [feature] = build([makeVenue({ cheapestPrice: null })], new Map([["venue-1", estimateDecision(6.6)]]));
    expect(defined(feature).properties?.priceLabel).toBe("£6.60");
    expect(defined(feature).properties?.standing).toBe("estimate");
  });

  it("never displaces a price the pub can stand behind", () => {
    const [feature] = build([makeVenue({ cheapestPrice: 5.4 })], new Map([["venue-1", estimateDecision(6.6)]]));
    expect(defined(feature).properties?.priceLabel).toBe("£5.40");
  });

  it("stays silent under a drink lens, whose promise is a corroborated category price", () => {
    const venue = makeVenue({ cheapestPrice: null });
    const [feature] = pubsToGeoJSON(
      [venue],
      signals,
      null,
      "wine",
      null,
      null,
      new Map(),
      new Map([["venue-1", estimateDecision(6.6)]]),
    ).features;
    expect(defined(feature).properties?.priceLabel).toBeUndefined();
    expect(defined(feature).properties?.standing).toBe("estimate");
  });

  it("puts no label on a pub whose standing is none", () => {
    const [feature] = build([makeVenue({ cheapestPrice: null })], new Map([["venue-1", priceStandingFor({})]]));
    expect(defined(feature).properties?.priceLabel).toBeUndefined();
    expect(defined(feature).properties?.standing).toBe("none");
  });
});
