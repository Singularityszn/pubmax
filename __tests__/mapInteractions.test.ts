import { describe, expect, it, vi } from "vitest";

import {
  PUB_FIRST_LAYERS,
  wireClickRouting,
} from "@/components/map/canvas/interactions";
import { pubsToGeoJSON } from "@/lib/mapGeoJson";
import { ukBasePubsToGeoJSON, type UkBasePub } from "@/lib/ukBasePubs";
import type { Landmark } from "@/lib/landmarks";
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

describe("landmark interactions", () => {
  it("opens the landmark inspector from a label that survived icon collision", () => {
    const bigBen: Landmark = {
      id: "big-ben",
      name: "Big Ben",
      coordinates: [-0.1246, 51.5007],
      history: "History",
      icon: "clock-tower",
      source: { label: "UK Parliament", url: "https://example.com" },
    };
    let clickHandler: ((event: { point: { x: number; y: number } }) => void) | undefined;
    const map = {
      on: vi.fn((event: string, handler: typeof clickHandler) => {
        if (event === "click") clickHandler = handler;
      }),
      getLayer: vi.fn(() => ({})),
      queryRenderedFeatures: vi.fn(() => [{
        layer: { id: "landmarks-label" },
        properties: { id: "big-ben" },
      }]),
      getZoom: vi.fn(() => 11.5),
    };
    const selectLandmark = vi.fn();
    const cinematic = vi.fn();

    wireClickRouting(map as never, {
      selectLandmark,
      setHoveredVenue: vi.fn(),
      setActivePoi: vi.fn(),
      onVenueClickRef: { current: vi.fn() },
      onUkBasePubClickRef: { current: vi.fn() },
      onRouteStopClickRef: { current: vi.fn() },
      onTonightOpportunityClickRef: { current: vi.fn() },
      cityLandmarksRef: { current: [bigBen] },
      tonightOpportunitiesRef: { current: [] },
      cinematic,
    });

    clickHandler?.({ point: { x: 100, y: 200 } });

    expect(PUB_FIRST_LAYERS.indexOf("landmarks-label")).toBeGreaterThan(
      PUB_FIRST_LAYERS.indexOf("clusters"),
    );
    expect(selectLandmark).toHaveBeenCalledWith(bigBen);
    expect(cinematic).toHaveBeenCalledWith(
      expect.objectContaining({ center: bigBen.coordinates, zoom: 13 }),
      "landmark",
      "user",
    );
  });
});

describe("venue pin interactions", () => {
  it("keeps the displayed base pin price without revealing a withheld estimate", () => {
    const pub: UkBasePub = {
      id: "venue-uk-n42", name: "The Anchor", kind: "pub", address: "", curatedVenueId: "", lat: 51.5, lng: -0.1,
      estimate: { priceGbp: 5.5, basis: "nearby", sampleSize: 3, detail: 2, computedAt: "2026-11-13T03:24:34.629Z" },
    };
    let click: ((event: { point: { x: number; y: number } }) => void) | undefined;
    const select = vi.fn();
    const queryRenderedFeatures = vi.fn();
    wireClickRouting({
      on: (event: string, handler: typeof click) => { if (event === "click") click = handler; },
      getLayer: () => ({}),
      queryRenderedFeatures,
    } as never, {
      selectLandmark: vi.fn(), setHoveredVenue: vi.fn(), setActivePoi: vi.fn(),
      onVenueClickRef: { current: vi.fn() }, onUkBasePubClickRef: { current: select },
      onRouteStopClickRef: { current: vi.fn() }, onTonightOpportunityClickRef: { current: vi.fn() },
      cityLandmarksRef: { current: [] }, tonightOpportunitiesRef: { current: [] }, cinematic: vi.fn(),
    });
    for (const features of [
      ukBasePubsToGeoJSON([{ ...pub, listedPint: [670, "2026-12-01"] }]),
      ukBasePubsToGeoJSON([pub], null, null, new Map([[pub.id, "absent"]])),
      ukBasePubsToGeoJSON([pub]),
    ]) {
      queryRenderedFeatures.mockReturnValue([{ ...features.features[0], layer: { id: "uk-base-point" } }]);
      click?.({ point: { x: 10, y: 100 } });
    }
    expect(select.mock.calls.map(([selected, price]) => [selected.id, price])).toEqual([
      [pub.id, "£6.70"], [pub.id, "£5.50"], [pub.id, null],
    ]);
  });

  it.each(["pubs-point", "pubs-price-pill", "pubs-point-selected", "pubs-price-pill-selected"])(
    "omits aging prices when selecting %s",
    (layer) => {
      let clickHandler: ((event: { point: { x: number; y: number } }) => void) | undefined;
      let aging = false;
      const map = {
        on: vi.fn((event: string, handler: typeof clickHandler) => {
          if (event === "click") clickHandler = handler;
        }),
        getLayer: vi.fn(() => ({})),
        queryRenderedFeatures: vi.fn(() => [{
          layer: { id: layer },
          properties: { id: "venue-a", priceLabel: "£5.50", aging },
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
      aging = true;
      clickHandler?.({ point: { x: 10, y: 100 } });

      expect(onVenueClick.mock.calls).toEqual([
        ["venue-a", "£5.50"],
        ["venue-a", null],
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
});

describe("cluster rim interactions", () => {
  // The casing and the count on the rim overhang the `clusters` circle, so the
  // outer part of the visible disc must still open the cluster.
  function clickWith(layerId: string, zoom = 14, current = 12, clusterMaxZoom = 13) {
    let clickHandler: ((event: { point: { x: number; y: number } }) => void) | undefined;
    const reply = Promise.resolve(zoom);
    const expansion = vi.fn(() => reply);
    const source = { getClusterExpansionZoom: expansion, getClusterOptions: () => ({ clusterMaxZoom }) };
    const cinematic = vi.fn();
    const map = {
      on: vi.fn((event: string, handler: typeof clickHandler) => {
        if (event === "click") clickHandler = handler;
      }),
      getLayer: vi.fn(() => ({})),
      getSource: vi.fn(() => source),
      queryRenderedFeatures: vi.fn(() => [{
        layer: { id: layerId },
        properties: { cluster_id: 7 },
        geometry: { type: "Point", coordinates: [-0.12, 51.5] },
      }]),
      getZoom: vi.fn(() => current),
    };
    wireClickRouting(map as never, {
      selectLandmark: vi.fn(),
      setHoveredVenue: vi.fn(),
      setActivePoi: vi.fn(),
      onVenueClickRef: { current: vi.fn() },
      onUkBasePubClickRef: { current: vi.fn() },
      onRouteStopClickRef: { current: vi.fn() },
      onTonightOpportunityClickRef: { current: vi.fn() },
      cityLandmarksRef: { current: [] },
      tonightOpportunitiesRef: { current: [] },
      cinematic,
    });
    clickHandler?.({ point: { x: 1, y: 1 } });
    return { expansion, map, cinematic, reply };
  }

  it.each([
    [7, 13, 12, 13], [18, 13, 12, 13], [14, 14, 12, 13],
    [5, 13, 12, 13], [22, 13, 12, 13], [14, 12, 11, 11],
  ])(
    "bounds a worker reply of %i to zoom %i from %i with a cluster limit of %i",
    async (zoom, expected, current, limit) => {
      const { cinematic, reply } = clickWith("clusters", zoom, current, limit);
      await reply;
      expect(cinematic).toHaveBeenCalledWith(
        expect.objectContaining({ center: [-0.12, 51.5], zoom: expected }),
        "cluster", "user", expect.any(Number),
      );
    },
  );

  it("keeps the newest cluster target when the previous move reaches its zoom first", async () => {
    const { cinematic, map, reply } = clickWith("clusters", 13);
    map.getZoom.mockReturnValue(13);
    await reply;
    expect(cinematic).toHaveBeenCalledWith(
      expect.objectContaining({ center: [-0.12, 51.5], zoom: 13 }),
      "cluster", "user", expect.any(Number),
    );
  });

  it.each(["clusters", "cluster-count-badge", "clusters-casing"])(
    "a tap that lands only on %s expands the cluster",
    (layerId) => {
      const { expansion, map } = clickWith(layerId);
      expect(expansion).toHaveBeenCalledWith(7);
      // And the query asked for that layer, so a real tap can reach it.
      const asked = (map.queryRenderedFeatures.mock.calls[0] as unknown[])[1] as { layers: string[] };
      expect(asked.layers).toContain(layerId);
    },
  );
});
