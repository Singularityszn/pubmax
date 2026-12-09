import { readFileSync } from "node:fs";
import { join } from "node:path";

import { Supercluster } from "@maplibre/geojson-vt";
import { afterEach, describe, expect, it, vi } from "vitest";

import { CLUSTER_MAX_ZOOM, CLUSTER_RADIUS_PX } from "@/components/map/canvas/buildScene";
import { CLUSTER_PRICE_KEY_NONE, CLUSTER_PRICE_NONE } from "@/components/map/canvas/filters";
import { formatPinPriceLabel, pubsToGeoJSON } from "@/components/map/canvas/geojson";
import { getCity } from "@/lib/cities";
import { MAP_ARRIVAL_BEARING_DEG } from "@/lib/mapArrivalBearing";
import {
  clusterAtZoom,
  frameCameraMatchesPreview,
  frameMatchesPreview,
  MAP_OPENING_PREVIEW_CAMERA,
  OPENING_CLUSTER_MAX_ZOOM,
  OPENING_CLUSTER_PRICE_KEY_NONE,
  OPENING_CLUSTER_PRICE_NONE,
  OPENING_CLUSTER_RADIUS_PX,
  openingDiscClaims,
  openingTurnBearing,
  projectAtCamera,
  streetsInViewDrawn,
  type MapOpeningFrame,
} from "@/lib/mapOpeningPreview";
import { MAP_EAGER_VENUE_INDEX_FILE } from "@/lib/mapEagerVenueIndexFile.mjs";
import { loadMapOpeningPreview } from "@/lib/mapOpeningPreview.server";
import { openingPreviewDiscs } from "@/lib/mapOpeningPreviewDiscs";
import { openingPricedVenues } from "@/lib/mapOpeningPricedVenues";
import { slimVenuesToPins } from "@/lib/slimPins";
import type { SlimVenue } from "@/lib/venuesSlim";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { defaultVenueKindVisibility, filterVenuesByKind } from "@/lib/venueKindFilters";

// The opening prices drawn by the /map document (lib/mapOpeningPreview.ts).
// These hold the arithmetic; e2e/map-opening-preview.spec.ts holds the same
// discs to the real engine's painted clusters in a browser.

const coreRows = rowsFromSlimPayload(
  JSON.parse(readFileSync(join(process.cwd(), MAP_EAGER_VENUE_INDEX_FILE), "utf8")),
) as SlimVenue[];

describe("opening priced venues", () => {
  it("keeps input order when priced pubs compete for an opening target", () => {
    const row: SlimVenue = {
      id: "plain", name: "Plain", lat: 51.52, lng: -0.12,
      borough: "Westminster", cheapestPrice: 6,
    };
    const story: SlimVenue = {
      ...row, id: "story", name: "Story",
      filterHints: { searchText: "story", amenities: { food: false, cocktails: false, beerGarden: false, nonAlcoholic: false }, curation: { nearWater: false, hasStory: true }, canonical: true },
    };
    const cheaper: SlimVenue = { ...row, id: "cheaper", cheapestPrice: 3 };
    const unpriced: SlimVenue = { ...row, id: "unpriced", cheapestPrice: null };
    const result = openingPricedVenues([unpriced, row, cheaper, story]);
    expect(result.map((venue) => venue.id)).toEqual(["plain"]);
    expect(result[0]?.figure).toBe("£6");
    expect(openingPricedVenues([cheaper, row, story]).map((venue) => venue.id)).toEqual(["cheaper"]);
    expect(openingPricedVenues([story, row, cheaper]).map((venue) => venue.id)).toEqual(["story"]);
  });
});

function coreFeatures() {
  const venues = filterVenuesByKind(slimVenuesToPins(coreRows), defaultVenueKindVisibility());
  return pubsToGeoJSON(venues, new Map(), null).features;
}

describe("the restated clustering", () => {
  it("is the pubs source's own", () => {
    expect(OPENING_CLUSTER_RADIUS_PX).toBe(CLUSTER_RADIUS_PX);
    expect(OPENING_CLUSTER_MAX_ZOOM).toBe(CLUSTER_MAX_ZOOM);
    expect(OPENING_CLUSTER_PRICE_NONE).toBe(CLUSTER_PRICE_NONE);
    expect(OPENING_CLUSTER_PRICE_KEY_NONE).toBe(CLUSTER_PRICE_KEY_NONE);
  });

  it("opens on London's view with its bearing cleared, as a cold first visit does", () => {
    const view = getCity("london").mapView;
    expect(MAP_OPENING_PREVIEW_CAMERA).toEqual({
      center: view.center,
      zoom: view.zoom,
      pitch: view.pitch,
      bearing: 0,
    });
  });
});

describe("clusterAtZoom", () => {
  const options = {
    radiusPx: 56,
    maxZoom: 13,
    zoom: 12,
    map: (p: { price: number }) => ({ min: p.price }),
    reduce: (into: { min: number }, next: { min: number }) => {
      into.min = Math.min(into.min, next.min);
    },
  };

  it("folds near neighbours into one cluster at their weighted centre and keeps the cheapest", () => {
    const points = [
      { lng: -0.1, lat: 51.5, properties: { price: 6 } },
      { lng: -0.1001, lat: 51.5001, properties: { price: 4.5 } },
      { lng: -0.1002, lat: 51.4999, properties: { price: 5 } },
    ];
    const [cluster] = clusterAtZoom(points, options);
    expect(cluster?.count).toBe(3);
    expect(cluster?.props.min).toBe(4.5);
    expect(cluster?.lng).toBeCloseTo(-0.1001, 6);
  });

  it("leaves a point with nobody in reach unclustered", () => {
    const points = [
      { lng: -0.1, lat: 51.5, properties: { price: 6 } },
      { lng: 0.2, lat: 51.6, properties: { price: 4.5 } },
    ];
    expect(clusterAtZoom(points, options)).toEqual([]);
  });

  it("mints the cluster id the engine mints, from the origin's place in its level", () => {
    const points = [
      { lng: -0.1, lat: 51.5, properties: { price: 6 } },
      { lng: -0.1001, lat: 51.5001, properties: { price: 4.5 } },
    ];
    const [cluster] = clusterAtZoom(points, options);
    // Formed at z13 from index 0, then carried into z12 untouched: (0 << 5) + 14 + 2.
    expect(cluster?.id).toBe(16);
  });
});

// Measured on 2026-11-22 from maplibre-gl itself, at the 88px grouping radius:
// the clusters a cold first visit's phone painted at the moment its pins were
// revealed (390 x 844, through the app's own painted-pin probe), with their
// positions on screen. The engine's ids, centres and placement are the ground
// truth the build has to meet.
const ENGINE_PHONE_FRAME = [
  { id: 141, x: 103.8, y: 475.5, lng: -0.13515114784240723, lat: 51.512975845439854 },
  { id: 429, x: 144.7, y: 564.9, lng: -0.12794137001037598, lat: 51.50219796412196 },
  { id: 397, x: 14.6, y: 526.8, lng: -0.14908790588378906, lat: 51.506652329502344 },
] as const;

describe("projectAtCamera", () => {
  it.each(ENGINE_PHONE_FRAME)("puts cluster $id where the engine drew it", ({ x, y, lng, lat }) => {
    const at = projectAtCamera(lng, lat, MAP_OPENING_PREVIEW_CAMERA, 390, 844);
    expect(at.x).toBeCloseTo(x, 0);
    expect(at.y).toBeCloseTo(y, 0);
  });

  it("refuses a camera with a bearing rather than guess at the turn", () => {
    expect(() =>
      projectAtCamera(-0.1, 51.5, { ...MAP_OPENING_PREVIEW_CAMERA, bearing: -8 }, 390, 844),
    ).toThrow(/bearing/);
  });
});

describe("the build-time read", () => {
  // The path is spelled as literals so Next traces it; eslint.config.mjs holds
  // that shape. This holds the file it reads to the one the map loads first.
  it("draws the discs from the eager cell the map loads", async () => {
    const discs = await loadMapOpeningPreview();
    expect(discs.length).toBeGreaterThan(0);
    expect(discs).toEqual(openingPreviewDiscs(coreRows));
  });
});

describe("the opening layers a per-request map holds", () => {
  afterEach(() => {
    vi.doUnmock("node:fs/promises");
    vi.resetModules();
  });

  it("reads again after a failed read instead of holding an empty answer", async () => {
    vi.resetModules();
    const fs = await vi.importActual<typeof import("node:fs/promises")>("node:fs/promises");
    let failing = true;
    vi.doMock("node:fs/promises", () => ({
      ...fs,
      readFile: (...args: Parameters<typeof fs.readFile>) =>
        failing ? Promise.reject(new Error("EIO")) : fs.readFile(...args),
    }));
    const { loadMapOpeningLayers } = await import("@/lib/mapOpeningPreview.server");

    expect((await loadMapOpeningLayers()).discs).toEqual([]);
    failing = false;
    expect((await loadMapOpeningLayers()).discs).toEqual(openingPreviewDiscs(coreRows));
  });
});

describe("openingPreviewDiscs over the shipped eager cell", () => {
  const discs = openingPreviewDiscs(coreRows);

  it("draws every preview disc at its current engine cluster centre", () => {
    const engine = new Supercluster({ radius: CLUSTER_RADIUS_PX, extent: 512, maxZoom: CLUSTER_MAX_ZOOM });
    engine.load(coreFeatures() as GeoJSON.Feature<GeoJSON.Point>[]);
    const clusters = engine.getClusters([-180, -85, 180, 85], Math.floor(MAP_OPENING_PREVIEW_CAMERA.zoom));
    expect(discs.length).toBeGreaterThan(0);
    for (const disc of discs) {
      const cluster = clusters.find((candidate) => candidate.properties?.cluster_id === disc.id);
      expect(cluster, `cluster ${disc.id}`).toBeDefined();
      const [lng, lat] = cluster!.geometry.coordinates;
      expect(Math.abs(disc.lng - lng!)).toBeLessThan(1e-5);
      expect(Math.abs(disc.lat - lat!)).toBeLessThan(1e-5);
    }
  });

  it("prints each disc's cheapest price the way a pin writes it, cheapest first", () => {
    expect(discs.length).toBeGreaterThan(0);
    for (const disc of discs) expect(disc.figure).toBe(formatPinPriceLabel(disc.priceGbp));
    const prices = discs.map((disc) => disc.priceGbp);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
  });

  it("claims exactly what the map's own features cluster to", () => {
    const claims = openingDiscClaims(coreFeatures());
    expect(claims.map((c) => [c.id, c.count, c.priceGbp]).sort()).toEqual(
      discs.map((d) => [d.id, d.count, d.priceGbp]).sort(),
    );
  });
});

describe("frameMatchesPreview", () => {
  const discs = openingPreviewDiscs(coreRows);
  const frame = (over: Partial<MapOpeningFrame> = {}): MapOpeningFrame => ({
    features: coreFeatures(),
    camera: { ...MAP_OPENING_PREVIEW_CAMERA },
    ...over,
  });

  it("accepts the frame the preview was drawn from", () => {
    expect(frameMatchesPreview(frame(), discs)).toBe(true);
  });

  it("accepts a source with no pubs yet, which contradicts nothing", () => {
    expect(frameMatchesPreview(frame({ features: [] }), discs)).toBe(true);
  });

  it("refuses a camera that has moved", () => {
    expect(
      frameMatchesPreview(
        frame({ camera: { ...MAP_OPENING_PREVIEW_CAMERA, center: [-0.09, 51.51] } }),
        discs,
      ),
    ).toBe(false);
    expect(frameMatchesPreview(frame({ camera: { ...MAP_OPENING_PREVIEW_CAMERA, zoom: 14 } }), discs)).toBe(false);
  });

  it("accepts the camera the arrival turn leaves, and nothing turned further", () => {
    const turned = (bearing: number) =>
      frame({ camera: { ...MAP_OPENING_PREVIEW_CAMERA, bearing: MAP_OPENING_PREVIEW_CAMERA.bearing + bearing } });
    expect(frameMatchesPreview(turned(MAP_ARRIVAL_BEARING_DEG), discs)).toBe(true);
    expect(frameMatchesPreview(turned(MAP_ARRIVAL_BEARING_DEG + 1), discs)).toBe(false);
  });

  it("keeps the camera of a frame whose pubs differ, and not of a moved one", () => {
    expect(frameCameraMatchesPreview(frame({ features: coreFeatures().slice(1) }))).toBe(true);
    expect(
      frameCameraMatchesPreview(frame({ camera: { ...MAP_OPENING_PREVIEW_CAMERA, zoom: 14 } })),
    ).toBe(false);
  });

  it("refuses a frame where a drinker's lower price changed a disc's figure", () => {
    const features = coreFeatures();
    const disc = discs[discs.length - 1]!;
    // Lower the dearest disc's cheapest pub below every other figure.
    const member = features.find(
      (feature) =>
        typeof feature.properties?.clusterPrice === "number" &&
        Math.round(feature.properties.clusterPrice * 100) === Math.round(disc.priceGbp * 100),
    );
    expect(member).toBeDefined();
    member!.properties = { ...member!.properties, clusterPrice: 1.5 };
    expect(frameMatchesPreview(frame({ features }), discs)).toBe(false);
  });

  it("refuses a frame where a live price moved the cheapest pub to another band, which recolours its figure", () => {
    const features = coreFeatures();
    const disc = discs[0]!;
    // The cheapest disc's cheapest pub keeps its figure but changes band, so
    // the disc's id, count and price all hold and only its figure's ink differs.
    const member = features.find(
      (feature) =>
        typeof feature.properties?.clusterPrice === "number" &&
        Math.round(feature.properties.clusterPrice * 100) === Math.round(disc.priceGbp * 100),
    );
    expect(member).toBeDefined();
    const bucket = member!.properties!.bucket as number;
    member!.properties = { ...member!.properties, bucket: bucket === 2 ? 1 : 2 };
    expect(frameMatchesPreview(frame({ features }), discs)).toBe(false);
  });

  it("refuses a frame with a pub more or fewer", () => {
    expect(frameMatchesPreview(frame({ features: coreFeatures().slice(1) }), discs)).toBe(false);
  });
});

describe("openingTurnBearing", () => {
  const from = { ...MAP_OPENING_PREVIEW_CAMERA };

  it("reads a camera that only turned, as far as the arrival turn turns it", () => {
    expect(openingTurnBearing({ ...from, bearing: from.bearing + 1.5 }, from)).toBeCloseTo(from.bearing + 1.5);
    expect(openingTurnBearing({ ...from, bearing: from.bearing + MAP_ARRIVAL_BEARING_DEG }, from)).toBeCloseTo(
      from.bearing + MAP_ARRIVAL_BEARING_DEG,
    );
  });

  it("refuses a turn past the arrival turn", () => {
    expect(openingTurnBearing({ ...from, bearing: from.bearing + MAP_ARRIVAL_BEARING_DEG + 0.5 }, from)).toBeNull();
  });

  it("refuses any move that is more than a turn", () => {
    expect(openingTurnBearing({ ...from, bearing: from.bearing + 1, zoom: from.zoom + 0.1 }, from)).toBeNull();
    expect(openingTurnBearing({ ...from, bearing: from.bearing + 1, pitch: from.pitch + 1 }, from)).toBeNull();
    expect(
      openingTurnBearing({ ...from, bearing: from.bearing + 1, center: [from.center[0] + 0.001, from.center[1]] }, from),
    ).toBeNull();
  });
});

describe("streetsInViewDrawn", () => {
  const drawn = { primaryTilePainted: true, tilesSettled: true, unrecoveredTileFailures: false };

  it("holds when a basemap tile painted and every tile in view settled", () => {
    expect(streetsInViewDrawn(drawn)).toBe(true);
  });

  it("refuses settled tiles when one of them failed", () => {
    // MapLibre's areTilesLoaded() counts an errored tile as settled, so one
    // good tile beside a failed one would otherwise claim streets that are
    // not there.
    expect(streetsInViewDrawn({ ...drawn, unrecoveredTileFailures: true })).toBe(false);
  });

  it("refuses before any basemap tile painted, or while tiles are still loading", () => {
    expect(streetsInViewDrawn({ ...drawn, primaryTilePainted: false })).toBe(false);
    expect(streetsInViewDrawn({ ...drawn, tilesSettled: false })).toBe(false);
  });
});
