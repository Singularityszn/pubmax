import { describe, expect, it, vi } from "vitest";

import {
  wireClickRouting,
} from "@/components/map/canvas/interactions";
import { pubsToGeoJSON } from "@/lib/mapGeoJson";
import { ukBasePubsToGeoJSON } from "@/lib/ukBasePubs";
import type { Venue } from "@/lib/venues";

function makeVenue(overrides: Partial<Venue> = {}): Venue {
  return {
    id: "venue-a",
    name: "The A Arms",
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

describe("venue pin interactions", () => {
  it.each(["pubs-point", "pubs-price-pill", "pubs-point-selected", "pubs-price-pill-selected"])(
    "hands the card the price %s draws, recorded or estimate",
    (layer) => {
      let clickHandler: ((event: { point: { x: number; y: number } }) => void) | undefined;
      let estimated = false;
      const map = {
        on: vi.fn((event: string, handler: typeof clickHandler) => {
          if (event === "click") clickHandler = handler;
        }),
        getLayer: vi.fn(() => ({})),
        queryRenderedFeatures: vi.fn(() => [{
          layer: { id: layer },
          properties: { id: "venue-a", priceLabel: "£5.50", estimated },
        }]),
      };
      const onVenueClick = vi.fn();
      wireClickRouting(map as never, {
        selectLandmark: vi.fn(),
        setHoveredVenue: vi.fn(),
        setActivePoi: vi.fn(),
        onVenueClickRef: { current: onVenueClick },
        onUkBasePubClickRef: { current: vi.fn() },
        onRouteStopClickRef: { current: vi.fn() },
        onTonightOpportunityClickRef: { current: vi.fn() },
        cityLandmarksRef: { current: [] },
        tonightOpportunitiesRef: { current: [] },
        cinematic: vi.fn(),
      });

      clickHandler?.({ point: { x: 10, y: 100 } });
      estimated = true;
      clickHandler?.({ point: { x: 10, y: 100 } });

      expect(onVenueClick.mock.calls).toEqual([
        ["venue-a", "£5.50"],
        ["venue-a", "£5.50"],
      ]);
    },
  );

  it("routes each visible pin to its own GeoJSON venue id when hit boxes overlap", () => {
    const venueA = makeVenue({ id: "venue-a", name: "The A Arms" });
    const venueB = makeVenue({
      id: "venue-b",
      name: "The B Arms",
      latitude: 51.5002,
      longitude: -0.1002,
    });
    const features = pubsToGeoJSON([venueA, venueB], new Map(), null).features;
    const featureFor = (id: string) => features.find((feature) => feature.properties?.id === id)!;
    let clickHandler: ((event: { point: { x: number; y: number } }) => void) | undefined;
    const map = {
      on: vi.fn((event: string, handler: typeof clickHandler) => {
        if (event === "click") clickHandler = handler;
      }),
      getLayer: vi.fn(() => ({})),
      queryRenderedFeatures: vi.fn((point: { x: number; y: number }) => {
        // The selected symbol is larger and can overlap the neighbouring pin.
        // Both features are real rendered hits at B's tap point; routing must
        // use the pin at the tap, not whichever layer was added first.
        if (point.x === 10) {
          return [
            { ...featureFor("venue-a"), layer: { id: "pubs-point" } },
          ];
        }
        return [
          { ...featureFor("venue-a"), layer: { id: "pubs-point-selected" } },
          { ...featureFor("venue-b"), layer: { id: "pubs-point" } },
        ];
      }),
    };
    const onVenueClick = vi.fn();

    wireClickRouting(map as never, {
      selectLandmark: vi.fn(),
      setHoveredVenue: vi.fn(),
      setActivePoi: vi.fn(),
      onVenueClickRef: { current: onVenueClick },
      onUkBasePubClickRef: { current: vi.fn() },
      onRouteStopClickRef: { current: vi.fn() },
      onTonightOpportunityClickRef: { current: vi.fn() },
      cityLandmarksRef: { current: [] },
      tonightOpportunitiesRef: { current: [] },
      cinematic: vi.fn(),
    });

    clickHandler?.({ point: { x: 10, y: 100 } });
    clickHandler?.({ point: { x: 20, y: 100 } });

    expect(features.map((feature) => feature.properties?.id)).toEqual([
      "venue-a",
      "venue-b",
    ]);
    expect(onVenueClick.mock.calls.map(([id]) => id)).toEqual([
      "venue-a",
      "venue-b",
    ]);
  });

  it("hands a drink-lens pin its price without label text", () => {
    const venue = makeVenue({ id: "venue-wine" });
    const lensPrices = new Map([
      ["venue-wine", { venueId: "venue-wine", category: "wine" as const, categoryLabel: "Wine", priceGbp: 6.5, source: "community" as const }],
    ]);
    const [feature] = pubsToGeoJSON([venue], new Map(), null, null, null, null, lensPrices).features;
    let clickHandler: ((event: { point: { x: number; y: number } }) => void) | undefined;
    const map = {
      on: vi.fn((event: string, handler: typeof clickHandler) => {
        if (event === "click") clickHandler = handler;
      }),
      getLayer: vi.fn(() => ({})),
      queryRenderedFeatures: vi.fn(() => [{ ...feature, layer: { id: "pubs-point" } }]),
    };
    const onVenueClick = vi.fn();

    wireClickRouting(map as never, {
      selectLandmark: vi.fn(),
      setHoveredVenue: vi.fn(),
      setActivePoi: vi.fn(),
      onVenueClickRef: { current: onVenueClick },
      onUkBasePubClickRef: { current: vi.fn() },
      onRouteStopClickRef: { current: vi.fn() },
      onTonightOpportunityClickRef: { current: vi.fn() },
      cityLandmarksRef: { current: [] },
      tonightOpportunitiesRef: { current: [] },
      cinematic: vi.fn(),
    });

    clickHandler?.({ point: { x: 10, y: 100 } });

    expect(onVenueClick).toHaveBeenCalledWith("venue-wine", "£6.50");
  });

  it("hands an OpenStreetMap pin the price it draws, listed or estimate, and no price when it draws none", () => {
    const pubs = [
      { id: "venue-uk-w1", name: "The Prince Arthur", address: "Eversholt Street", lat: 51.53, lng: -0.133, curatedVenueId: "", kind: "pub" as const, listedPint: [700, "2026-04-12"] as [number, string] },
      { id: "venue-uk-w2", name: "The Bare Pub", address: "", lat: 51.53, lng: -0.134, curatedVenueId: "", kind: "pub" as const },
      { id: "venue-uk-n3", name: "Eastnor Castle", address: "", lat: 51.53, lng: -0.135, curatedVenueId: "", kind: "pub" as const, estimate: { priceGbp: 6.55, basis: "nearby" as const, sampleSize: 12, detail: 0.8, computedAt: "2026-12-18" } },
    ];
    const presence = new Map(pubs.map((pub) => [pub.id, "absent" as const]));
    const onUkBasePubClick = vi.fn();
    for (const feature of ukBasePubsToGeoJSON(pubs, null, null, presence).features) {
      let clickHandler: ((event: { point: { x: number; y: number } }) => void) | undefined;
      const map = {
        on: vi.fn((event: string, handler: typeof clickHandler) => {
          if (event === "click") clickHandler = handler;
        }),
        getLayer: vi.fn(() => ({})),
        queryRenderedFeatures: vi.fn(() => [{ ...feature, layer: { id: "uk-base-point" } }]),
      };
      wireClickRouting(map as never, {
        selectLandmark: vi.fn(),
        setHoveredVenue: vi.fn(),
        setActivePoi: vi.fn(),
        onVenueClickRef: { current: vi.fn() },
        onUkBasePubClickRef: { current: onUkBasePubClick },
        onRouteStopClickRef: { current: vi.fn() },
        onTonightOpportunityClickRef: { current: vi.fn() },
        cityLandmarksRef: { current: [] },
        tonightOpportunitiesRef: { current: [] },
        cinematic: vi.fn(),
      });
      clickHandler?.({ point: { x: 10, y: 100 } });
    }

    expect(onUkBasePubClick.mock.calls.map(([pub, price]) => [pub.id, price])).toEqual([
      ["venue-uk-w1", "£7.00"],
      ["venue-uk-w2", null],
      ["venue-uk-n3", "£6.55"],
    ]);
  });

  it("hands no price for a Spoons units pin, because its label is not a price", () => {
    const tap = (layer: string, properties: Record<string, unknown>) => {
      let clickHandler: ((event: { point: { x: number; y: number } }) => void) | undefined;
      const onVenueClick = vi.fn();
      const onUkBasePubClick = vi.fn();
      const map = {
        on: vi.fn((event: string, handler: typeof clickHandler) => {
          if (event === "click") clickHandler = handler;
        }),
        getLayer: vi.fn(() => ({})),
        queryRenderedFeatures: vi.fn(() => [{ type: "Feature", properties, geometry: { type: "Point", coordinates: [-0.13, 51.53] }, layer: { id: layer } }]),
      };
      wireClickRouting(map as never, {
        selectLandmark: vi.fn(),
        setHoveredVenue: vi.fn(),
        setActivePoi: vi.fn(),
        onVenueClickRef: { current: onVenueClick },
        onUkBasePubClickRef: { current: onUkBasePubClick },
        onRouteStopClickRef: { current: vi.fn() },
        onTonightOpportunityClickRef: { current: vi.fn() },
        cityLandmarksRef: { current: [] },
        tonightOpportunitiesRef: { current: [] },
        cinematic: vi.fn(),
      });
      clickHandler?.({ point: { x: 10, y: 100 } });
      return onVenueClick.mock.calls[0]?.[1] ?? onUkBasePubClick.mock.calls[0]?.[1];
    };

    const spoons = ukBasePubsToGeoJSON([{ id: "venue-uk-s1", name: "The Moon", address: "", lat: 51.53, lng: -0.13, curatedVenueId: "", kind: "pub" as const }]).features[0]!;
    expect(tap("uk-base-point", { ...spoons.properties, spoonsLabel: "2.3 units", spoonsBucket: 1 })).toBeNull();
  });
});
