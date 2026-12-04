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

  it("keeps a progressing index download beyond the idle deadline", async () => {
    vi.useFakeTimers();
    const cities = listEnabledCities().map(({ id, displayName }) => ({ id, name: displayName }));
    const encoded = new TextEncoder().encode(JSON.stringify({
      cities,
      venues: [{ id: "slow-pub", name: "Slow Arms", area: "Camden", cityId: "london" }],
    }));
    let stream: ReadableStreamDefaultController<Uint8Array>;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new ReadableStream<Uint8Array>({
      start(controller) { stream = controller; },
    }))));
    const { loadMapSearchIndex } = await freshLoader();
    const pending = loadMapSearchIndex();
    await vi.advanceTimersByTimeAsync(3000);
    stream!.enqueue(encoded.slice(0, 10));
    await vi.advanceTimersByTimeAsync(3000);
    stream!.enqueue(encoded.slice(10));
    stream!.close();
    const index = await pending;
    expect(searchMapSearchIndex(index, "Slow Arms").map((result) => result.id)).toContain("slow-pub");
    expect(loadSlimVenuesForCityResult).not.toHaveBeenCalled();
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

  it("finds names, aliases, areas and priced venues from the compact download", async () => {
    loadSlimVenuesForCityResult.mockResolvedValue({ rows: [], status: "ready" });
    const cities = listEnabledCities().map(({ id, displayName }) => ({ id, name: displayName }));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      version: 1, cities,
      venues: [
        ["alias", "The Lamb & Flag", "Covent Garden", "london", "Lamb & Flag - Operator", null, true, "2026-12-01"],
        ["other", "Grove Alehouse", "Manchester", "manchester"],
      ],
    }))));
    const { loadMapSearchIndex } = await freshLoader();
    const index = await loadMapSearchIndex();
    expect(searchMapSearchIndex(index, "lamb flag").map(row => row.id)).toContain("alias");
    expect(searchMapSearchIndex(index, "operator").map(row => row.id)).toContain("alias");
    expect(searchMapSearchIndex(index, "covent garden").map(row => row.id)).toContain("alias");
    expect(searchMapSearchIndex(index, "Grove Alehouse").map(row => row.id)).toContain("other");
    expect(index.venues.find(row => row.id === "alias")).toEqual({
      id: "alias", name: "The Lamb & Flag", area: "Covent Garden", cityId: "london",
      sourceName: "Lamb & Flag - Operator", hasPintPrice: true, priceObservedAt: "2026-12-01",
      searchNames: ["the lamb and flag", "the lamb flag", "lamb and flag operator", "lamb flag operator"],
      searchArea: "covent garden",
    });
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

  it("keeps venue kinds from city packs and held venues in search results", async () => {
    loadSlimVenuesForCityResult.mockImplementation(async (cityId) => ({
      rows: cityId === "london"
        ? [{ ...slimRow("hatton-bar", "Hatton Bar", "Camden"), kind: "bar" }]
        : [],
      status: "ready",
    }));
    const { loadMapSearchIndex } = await freshLoader();

    const index = await loadMapSearchIndex({
      currentCityId: "london",
      currentVenues: [{
        id: "hatton-food", name: "Hatton Kitchen", primaryBorough: "Camden", kind: "restaurant",
      }],
    });

    expect(searchMapSearchIndex(index, "Hatton")).toEqual([
      expect.objectContaining({ id: "hatton-bar", venueKind: "bar" }),
      expect.objectContaining({ id: "hatton-food", venueKind: "restaurant" }),
    ]);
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

  it("keeps a held venue the city pack lacks", async () => {
    loadSlimVenuesForCityResult.mockResolvedValue({ rows: [], status: "ready" });
    const { loadMapSearchIndex } = await freshLoader();

    const index = await loadMapSearchIndex({
      currentCityId: "london",
      currentVenues: OPENING_SHARD_VENUES,
    });

    expect(index.venues).toContainEqual({
      id: "venue-12ino21",
      name: "The Dolphin Tavern",
      area: "Camden",
      cityId: "london",
    });
  });

  it("asks again on the next search when a city pack did not load", async () => {
    loadSlimVenuesForCityResult.mockImplementation(async (cityId) =>
      cityId === "london"
        ? { rows: [], status: "unavailable" }
        : { rows: [], status: "ready" },
    );
    const { isCompleteMapSearchIndex, loadMapSearchIndex } = await freshLoader();

    const partial = await loadMapSearchIndex({
      currentCityId: "london",
      currentVenues: OPENING_SHARD_VENUES,
    });
    expect(isCompleteMapSearchIndex(partial)).toBe(false);
    expect(writeSurfaceSnapshot).not.toHaveBeenCalled();

    loadSlimVenuesForCityResult.mockImplementation(async (cityId) => ({
      rows: cityId === "london" ? LONDON_PACK : [],
      status: "ready",
    }));
    const retried = await loadMapSearchIndex({ currentCityId: "london" });

    expect(loadSlimVenuesForCityResult).toHaveBeenCalledTimes(
      listEnabledCities().length * 2,
    );
    expect(retried.venues.map((venue) => venue.id)).toContain("venue-eltcmh");
    expect(isCompleteMapSearchIndex(retried)).toBe(true);
    expect(writeSurfaceSnapshot).toHaveBeenCalledTimes(1);
  });
});
