import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { listEnabledCities, type CityId } from "@/lib/cities";
import { searchMapSearchIndex } from "@/lib/mapSearchIndex";
import type { SlimVenue, SlimVenueLoadResult } from "@/lib/venuesSlim";
import type { Venue } from "@/lib/venues";

const loadSlimVenuesForCityResult = vi.fn<(cityId: CityId) => Promise<SlimVenueLoadResult>>();
const writeSurfaceSnapshot = vi.fn();

vi.mock("@/lib/venuesSlim", () => ({
  loadSlimVenuesForCityResult: (cityId: CityId) => loadSlimVenuesForCityResult(cityId),
}));
vi.mock("@/lib/surfaceDataCache", () => ({
  readSurfaceSnapshot: () => undefined,
  writeSurfaceSnapshot: (...args: unknown[]) => writeSurfaceSnapshot(...args),
}));

function slimRow(id: string, name: string, borough: string): SlimVenue {
  return { id, name, borough, lat: 51.5, lng: -0.1 } as SlimVenue;
}

// The London pack as committed: three Dolphins across three boroughs, and the
// Blackfriar in the City.
const LONDON_PACK = [
  slimRow("venue-eltcmh", "The Blackfriar", "City of London"),
  slimRow("venue-12ino21", "The Dolphin Tavern", "Camden"),
  slimRow("venue-o1bguk", "The Dolphin", "Lewisham"),
  slimRow("venue-drjh14", "The Dolphin", "Hackney"),
];

// What the map holds after reading only the shards around its opening view.
const OPENING_SHARD_VENUES = [
  {
    id: "venue-12ino21",
    name: "The Dolphin Tavern",
    primaryBorough: "Camden",
    locality: undefined,
  },
] satisfies Pick<Venue, "id" | "name" | "primaryBorough" | "locality">[];

async function freshLoader() {
  vi.resetModules();
  return import("@/lib/mapSearchIndexLoader");
}

beforeEach(() => {
  loadSlimVenuesForCityResult.mockReset();
  writeSurfaceSnapshot.mockReset();
});

describe("loadMapSearchIndex", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("checks the index on the next key after losing the connection without repeating every failed pack", async () => {
    const fetchIndex = vi.fn().mockRejectedValue(new TypeError("Failed to fetch"));
    vi.stubGlobal("fetch", fetchIndex);
    loadSlimVenuesForCityResult.mockRejectedValue(new TypeError("Failed to fetch"));
    const { loadMapSearchIndex, isCompleteMapSearchIndex } = await freshLoader();
    const options = { currentCityId: "london" as const, currentVenues: OPENING_SHARD_VENUES };
    const first = await loadMapSearchIndex(options);
    expect(isCompleteMapSearchIndex(first)).toBe(false);
    expect(searchMapSearchIndex(first, "Dolphin").map(row => row.id)).toContain("venue-12ino21");
    const next = await loadMapSearchIndex({ ...options, typingAfter: first });
    expect(fetchIndex).toHaveBeenCalledTimes(2);
    expect(loadSlimVenuesForCityResult).toHaveBeenCalledTimes(listEnabledCities().length);
    expect(next).toBe(first);
    expect(writeSurfaceSnapshot).not.toHaveBeenCalled();

    fetchIndex.mockResolvedValueOnce(new Response(null, { status: 503 }));
    loadSlimVenuesForCityResult.mockImplementation(async cityId => ({
      rows: cityId === "london" ? LONDON_PACK : [], status: "ready",
    }));
    const recovered = await loadMapSearchIndex({ ...options, typingAfter: next });
    expect(isCompleteMapSearchIndex(recovered)).toBe(true);
    expect(searchMapSearchIndex(recovered, "Blackfriar").map(row => row.id)).toContain("venue-eltcmh");
  });

  it.each(["response", "body"])("falls back to city packs when the index %s stalls", async (stalled) => {
    vi.useFakeTimers();
    const never = new Promise<never>(() => {});
    vi.stubGlobal("fetch", vi.fn(() => stalled === "response"
      ? never
      : Promise.resolve(new Response(new ReadableStream({ pull: () => never })))));
    loadSlimVenuesForCityResult.mockImplementation(async (cityId) => ({
      rows: cityId === "london" ? LONDON_PACK : [],
      status: "ready",
    }));
    const { loadMapSearchIndex } = await freshLoader();
    const pending = loadMapSearchIndex();
    await vi.advanceTimersByTimeAsync(4000);
    const index = await pending;
    expect(searchMapSearchIndex(index, "Blackfriar").map((result) => result.id)).toContain("venue-eltcmh");
  });

  it("uses the prebuilt index to find same-name pubs without downloading venue packs", async () => {
    const cities = listEnabledCities().map(({ id, displayName }) => ({ id, name: displayName }));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      cities,
      venues: [
        { id: "one", name: "The Crown", area: "Camden", cityId: "london", searchNames: ["the crown"], searchArea: "camden" },
        { id: "two", name: "The Crown", area: "Soho", cityId: "london", searchNames: ["the crown"], searchArea: "soho" },
        { id: "three", name: "Crown Tavern", area: "London", cityId: "london", searchNames: ["crown tavern"], searchArea: "london" },
        { id: "alias", name: "The Lamb & Flag", area: "Covent Garden", cityId: "london", searchNames: ["the lamb and flag", "the lamb flag"], searchArea: "covent garden" },
      ],
    }), { status: 200 })));
    const { loadMapSearchIndex } = await freshLoader();
    const index = await loadMapSearchIndex();
    expect(searchMapSearchIndex(index, "Crown").map(row => row.id)).toEqual(["one", "two", "three"]);
    expect(searchMapSearchIndex(index, "lamb flag").map(row => row.id)).toEqual(["alias"]);
    expect(searchMapSearchIndex(index, "covent garden").map(row => row.id)).toEqual(["alias"]);
    expect(loadSlimVenuesForCityResult).not.toHaveBeenCalled();
  });

  it("carries only supported pub pint prices into the compact index", async () => {
    loadSlimVenuesForCityResult.mockImplementation(async (cityId) => ({
      rows: cityId === "london" ? [
        { ...slimRow("priced", "Test Arms", "Camden"), cheapestPrice: 4.7 },
        { ...slimRow("bar", "Test Bar", "Camden"), kind: "bar", cheapestPrice: 12 },
        { ...slimRow("invalid", "Test Invalid", "Camden"), cheapestPrice: -1 },
      ] : [],
      status: "ready",
    }));
    const { loadMapSearchIndex } = await freshLoader();
    const index = await loadMapSearchIndex();
    expect(index.venues.find((venue) => venue.id === "priced")?.pintPrice).toBe(4.7);
    expect(index.venues.find((venue) => venue.id === "bar")?.pintPrice).toBeUndefined();
    expect(index.venues.find((venue) => venue.id === "invalid")?.pintPrice).toBeUndefined();
  });

  it("answers for the whole current city, not just the shards the map has read", async () => {
    loadSlimVenuesForCityResult.mockImplementation(async (cityId) => ({
      rows: cityId === "london" ? LONDON_PACK : [],
      status: "ready",
    }));
    const { isCompleteMapSearchIndex, loadMapSearchIndex } = await freshLoader();

    const index = await loadMapSearchIndex({
      currentCityId: "london",
      currentVenues: OPENING_SHARD_VENUES,
    });

    expect(isCompleteMapSearchIndex(index)).toBe(true);
    expect(loadSlimVenuesForCityResult).toHaveBeenCalledWith("london");
    const dolphins = searchMapSearchIndex(index, "Dolphin")
      .filter((result) => result.kind === "venue")
      .map((result) => result.id)
      .sort();
    expect(dolphins).toEqual(["venue-12ino21", "venue-drjh14", "venue-o1bguk"]);
    expect(
      searchMapSearchIndex(index, "Blackfriar").some((result) => result.id === "venue-eltcmh"),
    ).toBe(true);
    expect(writeSurfaceSnapshot).toHaveBeenCalledTimes(1);
  });
});
