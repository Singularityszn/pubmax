import { readFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, describe, expect, it, vi } from "vitest";

import { cityMapOpeningLayers, openingNotePlace } from "@/lib/cityMapOpening";
import { pubsToGeoJSON } from "@/lib/mapGeoJson";
import {
  clusterAtZoom,
  frameMatchesPreview,
  MAP_OPENING_PREVIEW_CAMERA,
  openingDiscClaims,
  projectGround,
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
  it("lets a disc's cheapest pub say its figure, and no other pub", () => {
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
    for (const rows of [[unpriced, row, cheaper, story], [story, row, cheaper]]) {
      const result = openingPricedVenues(rows);
      expect(result.map((venue) => [venue.id, venue.figure])).toEqual([["cheaper", "£3.00"]]);
    }
    expect(openingPricedVenues([story, row, cheaper], (id) => id !== "cheaper")).toEqual([]);
  });

  it("draws another city's figures at that city's camera, and only from a row that records its price", () => {
    const recorded: SlimVenue = {
      id: "recorded", name: "Recorded", lat: 53.48, lng: -2.24, borough: "Manchester",
      cheapestPrice: 4.5, cheapestPint: "Bitter", priceSource: "menu", priceObservedAt: "2026-12-01",
    };
    const bare: SlimVenue = { ...recorded, id: "bare", lat: 53.56, cheapestPrice: 3, priceSource: undefined };
    expect(cityMapOpeningLayers("manchester", [recorded, bare]).earlyVenues).toEqual([
      expect.objectContaining({ id: "recorded", figure: "£4.50", drink: "Bitter", source: "menu", date: "2026-12-01", x: expect.closeTo(0), y: expect.closeTo(0) }),
    ]);
  });

  it("stands a city's loading note clear of every price at any screen height, or leaves it out", () => {
    const prices = [{ x: 0, y: 0 }, { x: 40, y: 150 }, { x: -60, y: 90 }];
    const note = openingNotePlace(prices, 42)!;
    for (const height of [480, 844, 1600]) {
      const at = projectGround(note, 42, height);
      for (const price of prices) {
        const mark = projectGround(price, 42, height);
        // A 150 x 28 px note and a 44 px figure, each drawn at its own scale.
        const apart = Math.abs(at.x - mark.x) >= 75 * at.scale + 22 * mark.scale ||
          Math.abs(at.y - mark.y) >= 14 * at.scale + 22 * mark.scale;
        expect(apart, `${height} px tall`).toBe(true);
      }
    }
    const crowded = Array.from({ length: 400 }, (_, index) => ({ x: (index % 20) * 30 - 285, y: Math.floor(index / 20) * 30 - 250 }));
    expect(openingNotePlace(crowded, 42)).toBeNull();
  });
});

function coreFeatures() {
  const venues = filterVenuesByKind(slimVenuesToPins(coreRows), defaultVenueKindVisibility());
  return pubsToGeoJSON(venues, new Map(), null).features;
}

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
});

// Measured on 2026-11-22 from maplibre-gl itself, at the 88px grouping radius:
// the clusters a cold first visit's phone painted at the moment its pins were
// revealed (390 x 844, through the app's own painted-pin probe), with their
// positions on screen. The engine's ids, centres and placement are the ground
// truth the build has to meet.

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
});
