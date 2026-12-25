import { featureFilter } from "@maplibre/maplibre-gl-style-spec";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import VenuePeekPintPrice from "@/components/map/VenuePeekPintPrice";
import type { VenuePriceLane } from "@/lib/venuePriceLane";

import { pricePillFilter } from "@/components/map/canvas/filters";
import { pubsToGeoJSON } from "@/lib/mapGeoJson";
import { withPinPrices } from "@/lib/mapPinPrice";
import { mapSearchVerifiedPrice } from "@/lib/mapSearchSuggest";
import type { VenueSignal } from "@/lib/venueSignal";
import type { Venue } from "@/lib/venues";

// Captain's decision: a price shows no staleness mark. An old figure renders
// exactly as a fresh one does, on the pin, the pill and the phone peek.

const NOW = Date.parse("2026-10-16T12:00:00Z");
const DAY = 24 * 60 * 60 * 1000;
const isoDay = (daysAgo: number) => new Date(NOW - daysAgo * DAY).toISOString().slice(0, 10);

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
    ...overrides,
  } as Venue;
}


const signal = (over: Partial<VenueSignal> = {}): VenueSignal => ({
  hasPintDrops: false,
  latestContributorPrice: null,
  ...over,
}) as VenueSignal;

function pinFor(venue: Venue, signals?: VenueSignal, lens = false, favoritePint: string | null = null) {
  const map = new Map<string, VenueSignal>(signals ? [[venue.id, signals]] : []);
  const fc = pubsToGeoJSON(
    [venue],
    map,
    favoritePint,
    null,
    null,
    null,
    lens ? new Map() : null,
    null,
    null,
    NOW,
  );
  return fc.features[0]!.properties as Record<string, unknown>;
}

describe("a pin's printed price looks the same however old it is", () => {
  it("draws a listed price read over a year ago exactly like a fresh one", () => {
    const fresh = pinFor(makeVenue({ cheapestPrice: 4.85, priceObservedAt: isoDay(14) }));
    const old = pinFor(makeVenue({ cheapestPrice: 4.85, priceObservedAt: isoDay(400) }));
    const undated = pinFor(makeVenue({ cheapestPrice: 4.85 }));
    expect(old).toEqual(fresh);
    expect(undated).toEqual(fresh);
  });

  it("draws a drinker's log past 30 days exactly like a recent one", () => {
    const venue = makeVenue({ cheapestPrice: 6.2, priceObservedAt: isoDay(2) });
    const recent = pinFor(venue, signal({ latestContributorPrice: 4.5, latestContributorAt: NOW - 2 * DAY }));
    const old = pinFor(venue, signal({ latestContributorPrice: 4.5, latestContributorAt: NOW - 40 * DAY }));
    expect(recent.priceLabel).toBe("£4.50");
    expect(old).toEqual(recent);
  });

  it("puts an old price on the price pill like any other", () => {
    const filter = featureFilter(pricePillFilter(""), "pubs-price-pill.filter").filter;
    const old = pinFor(makeVenue({ cheapestPrice: 4.85, priceObservedAt: isoDay(400) }));
    expect(filter({ zoom: 16 }, { type: 1, properties: old } as never)).toBe(true);
  });
});

describe("the phone peek's price chip", () => {
  const baseline = (observedOn: string | null): VenuePriceLane => ({
    lane: "baseline",
    cheapestPrice: 4.55,
    standing: "none",
    publisher: null,
    observedOn,
  });
  const render = (lane: VenuePriceLane, compact = false) =>
    renderToStaticMarkup(
      createElement(VenuePeekPintPrice, {
        venueId: "venue-x",
        isPub: true,
        lane,
        compact,
        bundle: {},
        pintTrust: null,
        detailLoading: false,
        priceReadStatus: "ready",
        dropReadStatus: "ready",
        onLog: () => {},
      }),
    );

  it.each([false, true])("renders an old or undated price exactly like a recent one in compact=%s", (compact) => {
    const recent = render(baseline(new Date(Date.now() - 20 * DAY).toISOString().slice(0, 10)), compact);
    expect(recent).toContain("£4.55");
    expect(render(baseline(new Date(Date.now() - 400 * DAY).toISOString().slice(0, 10)), compact)).toBe(recent);
    expect(render(baseline(null), compact)).toBe(recent);
  });
});

it("gives a search row the price of the pin", () => {
  const pub = makeVenue();
  const signals = new Map<string, VenueSignal>([[pub.id, { hasPintDrops: false, latestContributorPrice: 4.21 } as VenueSignal]]);
  expect(withPinPrices([pub], signals).map(mapSearchVerifiedPrice)).toEqual([4.21]);
});
