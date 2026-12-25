// The London restaurant layer (lib/londonRestaurants.ts): the pack decoder,
// the read, the curated-twin rule, when the layer shows, when the pack is
// read, and the tap that opens a restaurant's sheet.

import { describe, expect, it, vi } from "vitest";

import { wireClickRouting } from "@/components/map/canvas/interactions";
import {
  LONDON_RESTAURANT_PACK_PATH,
  londonRestaurantPackWanted,
  londonRestaurantsPassingMapFilters,
  londonRestaurantsWithoutCuratedTwin,
  loadLondonRestaurants,
  parseLondonRestaurantPack,
  type LondonRestaurant,
} from "@/lib/londonRestaurants";
import { initialFilters, type Filters } from "@/lib/venues";

const RULES_ROW = [
  "n101",
  "Rules",
  "35 Maiden Lane, London",
  51.51083,
  -0.12319,
  "restaurant",
  "Westminster",
];
const FURNIVAL_ROW = [
  "n25496840",
  "26 Furnival Street",
  "26, Furnival Street, London, EC4A 1JS",
  51.51671,
  -0.11036,
  "restaurant",
  "City of London",
];

function pack(rows: unknown[][], overrides: Record<string, unknown> = {}) {
  return {
    version: 3,
    kind: "restaurant",
    layer: "/data/london_venues/packs/0123456789abcdef/",
    count: rows.length,
    venues: rows.map(row => row.length === 7 ? [...row, "", ""] : row),
    ...overrides,
  };
}

function restaurant(overrides: Partial<LondonRestaurant> = {}): LondonRestaurant {
  return {
    id: "venue-osm-n1",
    name: "Dishoom",
    address: "",
    lat: 51.5124,
    lng: -0.1269,
    kind: "restaurant",
    borough: "Westminster",
    ...overrides,
  };
}

describe("parseLondonRestaurantPack", () => {
  it("decodes every row into a venue-osm restaurant", () => {
    expect(parseLondonRestaurantPack(pack([FURNIVAL_ROW]))).toEqual([
      {
        id: "venue-osm-n25496840",
        name: "26 Furnival Street",
        address: "26, Furnival Street, London, EC4A 1JS",
        lat: 51.51671,
        lng: -0.11036,
        kind: "restaurant",
        borough: "City of London",
      },
    ]);
  });
});

describe("loadLondonRestaurants", () => {
  it("reads only the matching bounded chunk for an explicit shared link", async () => {
    const prefix = "/data/london_restaurants/packs/0123456789abcdef/";
    const manifest = { version: 3, kind: "restaurant", urlPrefix: prefix, count: 2,
      shards: [{ id: "0", count: 1, firstId: "n101", lastId: "n101" }, { id: "1", count: 1, firstId: "n25496840", lastId: "n25496840" }] };
    const read = vi.fn(async (input: RequestInfo | URL) => Response.json(input === LONDON_RESTAURANT_PACK_PATH
      ? manifest : pack(input === `${prefix}0.json` ? [RULES_ROW] : [FURNIVAL_ROW])));
    const loaded = await loadLondonRestaurants(read, "venue-osm-n25496840");
    expect(loaded.map(row => row.name)).toEqual(["26 Furnival Street"]);
    expect(read.mock.calls.map(([url]) => url)).toEqual([LONDON_RESTAURANT_PACK_PATH, `${prefix}1.json`]);
    read.mockClear();
    expect(await loadLondonRestaurants(read, "venue-osm-w999")).toEqual([]);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("loads bounded chunks and refuses incomplete or off-site manifests", async () => {
    const prefix = "/data/london_restaurants/packs/0123456789abcdef/";
    const manifest = { version: 3, kind: "restaurant", urlPrefix: prefix, count: 2,
      shards: [{ id: "0", count: 1, firstId: "n101", lastId: "n101" }, { id: "1", count: 1, firstId: "n25496840", lastId: "n25496840" }] };
    const read = async (input: RequestInfo | URL) => Response.json(input === LONDON_RESTAURANT_PACK_PATH
      ? manifest : pack(input === `${prefix}0.json` ? [RULES_ROW] : [FURNIVAL_ROW]));
    expect((await loadLondonRestaurants(read)).map((row) => row.name)).toEqual(["Rules", "26 Furnival Street"]);
    await expect(loadLondonRestaurants(async (input) => Response.json(input === LONDON_RESTAURANT_PACK_PATH
      ? { ...manifest, count: 3 } : pack([RULES_ROW])))).rejects.toThrow(/count|malformed/);
    await expect(loadLondonRestaurants(async () => Response.json({ ...manifest, urlPrefix: "https://example.org/" })))
      .rejects.toThrow(/malformed/);
  });
});

describe("londonRestaurantsWithoutCuratedTwin", () => {
  it("keeps an explicitly selected OSM twin so its shared link can locate it", () => {
    const row = restaurant({ id: "venue-osm-n101", name: "The Anchor", lat: 51.5076, lng: -0.0948 });
    expect(londonRestaurantsWithoutCuratedTwin([row], [curated("The Anchor", 51.5076, -0.0948)], row.id)).toEqual([row]);
  });
  const curated = (name: string, latitude: number, longitude: number) => ({
    name,
    latitude,
    longitude,
  });

  it("keeps a restaurant that only shares a name with a far curated venue", () => {
    const anchor = restaurant({ name: "The Anchor", lat: 51.3, lng: -0.27 });
    expect(
      londonRestaurantsWithoutCuratedTwin([anchor], [curated("The Anchor", 51.5076, -0.0948)]),
    ).toEqual([anchor]);
  });

  it("keeps a restaurant beside a curated venue with another name", () => {
    const neighbour = restaurant({ name: "Barrafina" });
    expect(
      londonRestaurantsWithoutCuratedTwin([neighbour], [curated("Lamb & Flag", 51.5124, -0.1269)]),
    ).toEqual([neighbour]);
  });
});

describe("londonRestaurantsPassingMapFilters", () => {
  const dishoom = restaurant({ id: "venue-osm-n1", name: "Dishoom", address: "12 Upper St Martin's Lane" });
  const rules = restaurant({
    id: "venue-osm-n2",
    name: "Rules",
    address: "35 Maiden Lane",
    lat: 51.51083,
    lng: -0.12319,
  });
  const both = [dishoom, rules];
  const base: {
    filters: Filters;
    savedOnly: boolean;
    nearMe: { location: { lat: number; lng: number }; radiusKm: number } | null;
    selectedVenueId: string;
    curated: Parameters<typeof londonRestaurantsPassingMapFilters>[1]["curated"];
  } = {
    filters: initialFilters,
    savedOnly: false,
    nearMe: null,
    selectedVenueId: "",
    curated: [],
  };
  const pass = (overrides: Partial<typeof base>, filters: Partial<Filters> = {}) =>
    londonRestaurantsPassingMapFilters(both, {
      ...base,
      ...overrides,
      filters: { ...initialFilters, ...filters },
    }).map((place) => place.id);

  it("hides every restaurant while a filter asks what a row cannot answer", () => {
    const unanswerable: Partial<Filters>[] = [
      { maxPrice: 6 },
      { openNow: true },
      { zone: "1" },
      { canonicalOnly: true },
      { requirePintDrops: true },
      { requireBeerGarden: true },
      { requireNonAlcoholic: true },
      { requireLiveSports: true },
      { requireCocktails: true },
      { requireWater: true },
      { requireHeritage: true },
      { requireStepFree: true },
      { requireAccessibleToilet: true },
      { requireSeatedService: true },
      { drinkCategory: "gin" },
      { drinkBrand: "guinness" },
      { topShelfOnly: true },
    ];
    for (const filters of unanswerable) expect(pass({}, filters)).toEqual([]);
  });
});

describe("londonRestaurantPackWanted", () => {
  const base = { shown: true, held: false, zoom: 12, selectedVenueId: "", selectedIsCafe: false };

  it("waits for the priced pins, and asks for nothing while the layer is hidden", () => {
    expect(londonRestaurantPackWanted({ ...base, held: true })).toBe(false);
    expect(londonRestaurantPackWanted({ ...base, shown: false })).toBe(false);
  });
});

describe("the restaurant source and its tap", () => {
  it("opens the restaurant through the venue drawer, by its own id", () => {
    let clickHandler: ((event: { point: { x: number; y: number } }) => void) | undefined;
    const map = {
      on: vi.fn((event: string, handler: typeof clickHandler) => {
        if (event === "click") clickHandler = handler;
      }),
      getLayer: vi.fn(() => ({})),
      queryRenderedFeatures: vi.fn(() => [
        { layer: { id: "london-restaurant-point" }, properties: { id: "venue-osm-n25496840" } },
        { layer: { id: "landmarks-icon" }, properties: { id: "st-pauls" } },
      ]),
      getZoom: vi.fn(() => 15),
    };
    const onVenueClick = vi.fn();
    const selectLandmark = vi.fn();
    wireClickRouting(map as never, {
      selectLandmark,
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

    clickHandler?.({ point: { x: 10, y: 10 } });

    expect(onVenueClick).toHaveBeenCalledWith("venue-osm-n25496840");
    expect(selectLandmark).toHaveBeenCalledWith(null);
  });
});
