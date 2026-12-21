import { promises as fs } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";

const data = vi.hoisted(() => ({ base: vi.fn(), nearby: vi.fn(), lookup: vi.fn(), index: vi.fn(), prices: vi.fn(), bundle: vi.fn(), cached: vi.fn(), put: vi.fn(), key: vi.fn(), route: vi.fn(), reserve: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/verifiedClosedPubs", () => ({ isVerifiedClosedVenue: (id: string) => id === "venue-closed" }));
vi.mock("@/lib/mapOpeningSearch.server", () => ({ readMapSearchIndex: async () => ({ venues: [
  { id: "venue-lds-a", area: "Leeds", street: "North Street" },
  { id: "venue-lds-b", area: "Leeds", postcode: "LS1 1AA" },
] }) }));
vi.mock("@/lib/bundledVenueAliases", () => ({
  canonicalBundledVenueId: (id: string) => id === "venue-uk-n42" ? "venue-a" : id,
}));
vi.mock("@/lib/ukBaseIndex", () => ({ lookupUkBasePubs: data.base }));
vi.mock("@/lib/ukNationalPubSearch.server", () => ({ ukNationalPubsNear: data.nearby }));
vi.mock("@/lib/venueIndex", () => ({ lookupCanonicalVenue: data.lookup, readCityVenueIndex: data.index }));
vi.mock("@/lib/pintPriceLandingDataset.server", () => ({ loadPintPriceLandingVenuesOrThrow: data.prices }));
vi.mock("@/lib/ukPriceBundle.server", () => ({ ukPriceBundleRowsByVenue: data.bundle }));
vi.mock("@/lib/walkRouteStore", () => ({ walkRouteStore: () => ({ getLeg: data.cached, putLeg: data.put }) }));
vi.mock("@/lib/walkRouteProvider", () => ({ orsApiKey: data.key, fetchWalkLeg: data.route }));
vi.mock("@/lib/walkRouteBudget", () => ({ reserveOrsBudget: data.reserve }));

import { loadPubComparison, loadPubComparisonCatalogue, loadPubComparisonSeed, loadNearbyPubComparisons, loadThirdPub } from "@/lib/pubComparison.server";
import type { DrinkBrandPlaceLanding } from "@/lib/drinkBrandPlaceLanding";
import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import { streetRoundFor } from "@/lib/streetRound.server";
import { buildStreetRound } from "@/lib/streetRoundBuild.server";

const request = { venueIds: ["venue-a"], order: [{ category: "beer" as const, drinkLabel: "Guinness", serving: "pint", quantity: 1 }] };
const price = { measure: "pint", pint_name: "Guinness", price_gbp: 5, pub_url: "https://example.com/pub/a", scraped_at_values: "2026-10-01" };
const priced = [{ id: "venue-a", name: "The Crown", kind: "pub", address: "1 Upper Street", prices: [price] }];

beforeEach(() => {
  vi.clearAllMocks();
  data.lookup.mockImplementation(async (id: string) => ({ status: "found", canonicalId: id,
    venue: { id, name: "The Crown", kind: "pub", borough: "Islington", lat: 51.51, lng: -0.12 }, slimVenue: {} }));
  data.base.mockResolvedValue(new Map());
  data.nearby.mockReturnValue([]);
  data.prices.mockResolvedValue(priced);
  data.bundle.mockResolvedValue({ status: "ready", byVenue: new Map() });
  data.cached.mockResolvedValue(null);
  data.put.mockResolvedValue(undefined);
  data.key.mockReturnValue(null);
  data.route.mockResolvedValue(null);
  data.reserve.mockResolvedValue({ commit: () => true, release: async () => true });
});

describe("comparison service", () => {
  it("only publishes the street round with two dated, matching pints at the selected branches", async () => {
    const first = { ...priced[0], id: "venue-cee7f9", address: "1 Upper St" };
    const second = { ...priced[0], id: "venue-qky1h5", address: "9 Upper Street", prices: [{ ...price, price_gbp: 6.15 }] };
    const landing: DrinkBrandPlaceLanding = {
      kind: "borough", placeSlug: "islington", areaName: "Islington", placePhrase: "in Islington",
      brandSlug: "guinness", brandLabel: "Guinness", collectedAt: null, totalPricedVenues: 21, medianGbp: 6,
      rows: [{ rank: 1, venueId: first.id, venueName: "The Crown", borough: "Islington",
        pintName: "Guinness", priceGbp: 5, publisher: null }],
    };
    data.prices.mockResolvedValue([first, second]);
    const round = await buildStreetRound(landing);
    expect(round).toMatchObject({
      street: "Upper Street", quantity: 4, differencePence: 460,
      venues: [{ id: first.id, totalPence: 2000 }, { id: second.id, totalPence: 2460, date: "2026-10-01T00:00:00.000Z" }],
    });
    const read = vi.spyOn(fs, "readFile");
    try {
      const pack = { revision: MAP_DATA_REVISION, rounds: { islington: round } };
      read.mockResolvedValueOnce(JSON.stringify(pack));
      await expect(streetRoundFor(landing)).resolves.toEqual(round);
      read.mockResolvedValueOnce(JSON.stringify({ ...pack, revision: "other-build" }));
      await expect(streetRoundFor(landing)).resolves.toBeNull();
      read.mockResolvedValueOnce(JSON.stringify({ ...pack, rounds: { islington: { ...round, differencePence: 100 } } }));
      await expect(streetRoundFor(landing)).resolves.toBeNull();
    } finally {
      read.mockRestore();
    }
    data.prices.mockResolvedValue([first, { ...second, prices: [{ ...price, measure: "half" }] }]);
    await expect(buildStreetRound(landing)).resolves.toBeNull();
    data.prices.mockResolvedValue([first, { ...second, prices: [{ ...price, scraped_at_values: "" }] }]);
    await expect(buildStreetRound(landing)).resolves.toBeNull();
    data.prices.mockResolvedValue([first, { ...second, address: "9 Lower Street" }]);
    await expect(buildStreetRound(landing)).resolves.toBeNull();
    data.prices.mockResolvedValue([first, second]);
    await expect(buildStreetRound({ ...landing, rows: [{ ...landing.rows[0], priceGbp: 4 }] })).resolves.toBeNull();
  });

  it("finds a distinct third pub close to both choices regardless of order or price coverage", async () => {
    const rows = [0, 0.02, 0.001, 0.01, 0.009].map((offset, i) => ({
      id: "venue-" + "abcde"[i], name: "Pub " + i, kind: "pub", borough: "Camden",
      lng: -0.12 + offset, lat: 51.51, retired: i === 3,
    }));
    rows.push({ ...rows[3]!, id: "venue-closed", retired: false });
    rows.push({ ...rows[3]!, id: "venue-uk-n42", retired: false });
    data.lookup.mockImplementation(async (id: string) => ({ status: "found", canonicalId: id, venue: rows.find(v => v.id === id) }));
    data.index.mockResolvedValue(new Map(rows.map(venue => [venue.id, { venue }])));
    const { pub } = await loadThirdPub(["venue-a", "venue-b"]);
    expect(pub).toMatchObject({ id: "venue-e", name: "Pub 4" });
    const reversed = await loadThirdPub(["venue-b", "venue-a"]);
    expect(reversed.pub?.id).toBe(pub?.id);
    expect(reversed.pub?.distances).toEqual(pub?.distances.slice().reverse());
    expect(data.prices).not.toHaveBeenCalled();
    expect(data.bundle).not.toHaveBeenCalled();
    await expect(loadThirdPub(["venue-uk-n42", "venue-a"])).rejects.toMatchObject({ status: 400 });
    await expect(loadThirdPub(["venue-closed", "venue-a"])).rejects.toMatchObject({ status: 404 });
    data.lookup.mockResolvedValueOnce({ status: "found", canonicalId: "venue-c", venue: rows[0] });
    await expect(loadThirdPub(["venue-a", "venue-b"])).rejects.toMatchObject({ status: 404 });
    rows[1]!.lng += 1;
    expect(await loadThirdPub(["venue-a", "venue-b"])).toEqual({ pub: null });
  });

  it("finds complete nearby orders without treating missing drinks as free", async () => {
    const rows = ["venue-a", "venue-b", "venue-c", "venue-d", "venue-e"].map((id, i) => ({
      id, name: id, kind: "pub", borough: "London", lat: 51.51 + i * 0.001, lng: -0.12,
    }));
    data.index.mockResolvedValue(new Map(rows.map((venue) => [venue.id, { venue, slimVenue: {} }])));
    data.lookup.mockImplementation(async (id: string) => ({ status: "found", canonicalId: id,
      venue: rows.find((row) => row.id === id), slimVenue: {} }));
    data.prices.mockResolvedValue(rows.map((row, index) => ({ ...priced[0], id: row.id,
      prices: [{ ...price, measure: "pint", price_gbp: [8.70, 7.30, 8.30, 8.30, 9][index] }] })));
    const bundlePrice = (venueId: string, priceGbp: number) => ({ venueId, category: "alcohol-free", priceGbp,
      lane: "site-harvest", standing: "listed", sourceUrl: "https://example.com/menu", publisher: "Example", observedAt: "2026-12-01",
      drinkLabel: "Lucky Saint", servingSize: "pint" });
    data.bundle.mockResolvedValue({ status: "ready", byVenue: new Map([
      ["venue-a", [bundlePrice("venue-a", 7.65)]], ["venue-c", [bundlePrice("venue-c", 7.25)]],
      ["venue-d", [bundlePrice("venue-d", 7.25)]], ["venue-e", [bundlePrice("venue-e", 8)]],
    ]) });
    const input = { request: { ...request, venueIds: ["venue-a", "venue-b"], order: [
      { category: "beer" as const, drinkLabel: "Guinness", serving: "pint", quantity: 2 },
      { category: "alcohol-free" as const, drinkLabel: "Lucky Saint", serving: "pint", quantity: 1 },
    ] }, excludedVenueIds: ["venue-d"], budgetPence: 2400 };
    const result = await loadNearbyPubComparisons(input);
    expect(result.origin.totalPence).toBe(2505);
    expect(result.venues.map(({ id, totalPence }) => [id, totalPence])).toEqual([["venue-c", 2385]]);
    const ties = await loadNearbyPubComparisons({ ...input, excludedVenueIds: [] });
    expect(ties.venues.map(({ id }) => id)).toEqual(["venue-c", "venue-d"]);
    expect(data.lookup).toHaveBeenCalledTimes(5);
    const closer = rows.find((row) => row.id === "venue-e")!;
    closer.lat = 51.5105;
    const widerBudget = { ...input, budgetPence: 2700 };
    expect((await loadNearbyPubComparisons(widerBudget)).venues.map(({ id }) => id)).toEqual(["venue-c", "venue-e"]);
    const nearest = await loadNearbyPubComparisons({ ...widerBudget, sort: "distance" });
    expect(nearest.venues.map(({ id }) => id)).toEqual(["venue-e", "venue-c"]);
  });
  it.each(["Guinness", "Guinness, Dublin"])("starts with the chosen pub and the same serving of %s nearby", async (drinkLabel) => {
    const rows = [
      { id: "venue-a", latitude: 51.51, longitude: -0.12, measure: "pint" },
      { id: "venue-b", latitude: 51.511, longitude: -0.12, measure: "half" },
      { id: "venue-c", latitude: 51.512, longitude: -0.12, measure: "pint" },
      { id: "venue-d", latitude: 51.6, longitude: -0.12, measure: "pint" },
    ];
    data.prices.mockResolvedValue(rows.map((row) => ({ ...priced[0], ...row,
      prices: [{ ...price, measure: row.measure }] })));
    data.lookup.mockImplementation(async (id: string) => {
      const row = rows.find((item) => item.id === id)!;
      return { status: "found", canonicalId: id, venue: { id, name: id, kind: "pub", borough: "London",
        lat: row.latitude, lng: row.longitude }, slimVenue: {} };
    });
    data.index.mockResolvedValue(new Map(await Promise.all(rows.map(async ({ id }) => [id, await data.lookup(id)] as const))));
    const seed = await loadPubComparisonSeed({ venueId: "venue-a", category: "beer", drinkLabel, serving: "pint" });
    expect(seed.request).toEqual({ venueIds: ["venue-a", "venue-c"], order: request.order });
    expect(seed).toMatchObject(await loadPubComparisonCatalogue(seed.request.venueIds));
  });
  it("compares an undated listed bundle price", async () => {
    data.prices.mockResolvedValue([]);
    data.bundle.mockResolvedValue({ status: "ready", byVenue: new Map([["venue-a", [{
      venueId: "venue-a", name: "The Crown", category: "wine", priceGbp: 8,
      lane: "site-harvest", standing: "listed", sourceUrl: "https://example.com/menu",
      publisher: "Example", observedAt: "", basis: null, sampleSize: null,
      drinkLabel: "Merlot", servingSize: "175ml",
    }]]]) });
    const result = await loadPubComparison({ venueIds: ["venue-a"], order: [
      { category: "wine", drinkLabel: "Merlot", serving: "175ml", quantity: 1 },
    ] });
    expect(result.venues[0]?.totalPence).toBe(800);
  });
  it("uses exact branch identity and labels the source read date", async () => {
    const result = await loadPubComparison(request, undefined);
    expect(result.venues[0]).toMatchObject({ name: "The Crown", address: "1 Upper Street", totalPence: 500, mapHref: "/map?sel=venue-a" });
    expect(result.venues[0]?.items[0]?.evidence).toMatchObject({ date: "2026-10-01T00:00:00.000Z", dateMeaning: "source-read", sourceKind: "directory" });
  });

  it("does not turn a missing directory measure into an exact pint", async () => {
    data.prices.mockResolvedValue([{ ...priced[0], prices: [{ ...price, measure: undefined }] }]);
    expect((await loadPubComparison(request)).venues[0]?.totalPence).toBeNull();
  });

  it("does not convert a bottle or half in the legacy pint list into a pint", async () => {
    data.prices.mockResolvedValue([{ ...priced[0], prices: [
      { ...price, pint_name: "BOTTLED BEER" }, { ...price, pint_name: "Guinness half" },
    ] }]);
    const catalogue = await loadPubComparisonCatalogue(request.venueIds);
    expect(catalogue.drinks).toEqual([]);
  });

  it("keeps an explicitly listed half out of the pint price for the same drink", async () => {
    const drinkLabel = "Fixture Moon Ale";
    data.prices.mockResolvedValue([{ ...priced[0], prices: [
      { ...price, pint_name: drinkLabel, measure: "half", price_gbp: 3.21 },
      { ...price, pint_name: drinkLabel, measure: "pint", price_gbp: 6.54 },
    ] }]);
    const order = ["half pint", "pint"].map((serving) => ({ category: "beer" as const, drinkLabel, serving, quantity: 1 }));
    const result = await loadPubComparison({ ...request, order }, undefined);
    expect(result.venues[0]?.items.map((item) => item.lineTotalPence)).toEqual([321, 654]);
  });

  it("retains unavailable menu reads as a separate fact", async () => {
    data.bundle.mockResolvedValue({ status: "unavailable", byVenue: new Map() });
    const catalogue = await loadPubComparisonCatalogue(request.venueIds);
    expect(catalogue.coverage).toBe("partial");
    expect(catalogue.drinks).toEqual([{ key: '["beer","guinness","pint"]', category: "beer", drinkLabel: "Guinness", serving: "pint" }]);
  });

  it("reads a Leeds pair and nearby results without the London price index or London walks", async () => {
    const ids = ["venue-lds-a", "venue-lds-b"];
    const pubs = ids.map((id) => ({ id, name: "The Bell", kind: "pub", borough: "Leeds", lat: 53.79, lng: -1.55 }));
    data.lookup.mockImplementation(async (id: string) => ({ status: "found", canonicalId: id, venue: pubs.find((v) => v.id === id) }));
    data.index.mockResolvedValue(new Map(pubs.map((venue) => [venue.id, { venue }])));
    data.prices.mockRejectedValue(new Error("London offline"));
    const catalogue = await loadPubComparisonCatalogue(ids);
    expect(catalogue.meetingPoints).toEqual([]);
    expect(catalogue.venues.map(pub => pub.address)).toEqual(["North Street, Leeds", "Leeds, LS1 1AA"]);
    await loadNearbyPubComparisons({ request: { ...request, venueIds: ids }, excludedVenueIds: [] });
    expect(data.index).toHaveBeenCalledWith(expect.objectContaining({ id: "leeds" }));
    await expect(loadPubComparison({ ...request, venueIds: ids, meetingPointId: "big-ben" })).rejects.toMatchObject({ status: 400 });
    expect(data.route).not.toHaveBeenCalled();
    expect(data.prices).not.toHaveBeenCalled();
  });

  it("uses the national pub's point and rejects missing, closed or duplicate places", async () => {
    const id = "venue-uk-n123";
    const pub = { id, name: "The Three Cups", kind: "pub", lat: 53.95, lng: -1.08, address: "York", curatedVenueId: "" };
    data.base.mockResolvedValue(new Map([[id, { status: "ready", pub }]]));
    const result = await loadPubComparison({ ...request, venueIds: [id] });
    expect(result.venues[0]).toMatchObject({ id, address: "York", totalPence: null });
    const link = new URL(result.venues[0]!.mapHref, "https://pubmaxxing.com");
    expect(link.pathname).toBe("/map");
    expect(Object.fromEntries(link.searchParams)).toEqual({ uk: "1", sel: id, at: "53.9500,-1.0800" });
    data.base.mockResolvedValue(new Map([[id, { status: "missing" }]]));
    await expect(loadPubComparisonCatalogue([id])).rejects.toMatchObject({ status: 404 });
    data.base.mockResolvedValue(new Map([[id, { status: "ready", pub: { ...pub, curatedVenueId: "venue-a" } }]]));
    await expect(loadPubComparisonCatalogue([id, "venue-a"])).rejects.toMatchObject({ status: 400 });
    data.base.mockResolvedValue(new Map([[id, { status: "unavailable" }]]));
    await expect(loadPubComparisonCatalogue([id])).rejects.toMatchObject({ status: 503 });
  });

  it("refuses two aliases for the same pub", async () => {
    const saved = await loadPubComparison({ ...request, venueIds: ["venue-uk-n42"] });
    expect(saved.venues[0]).toMatchObject({ id: "venue-a", totalPence: 500 });
    expect(data.base).not.toHaveBeenCalled();
    await expect(loadPubComparisonCatalogue(["venue-uk-n42", "venue-a"])).rejects.toMatchObject({ status: 400 });
    data.lookup.mockImplementation(async () => ({ status: "found", canonicalId: "venue-a",
      venue: { id: "venue-a", name: "The Crown", borough: "Islington", lat: 51.51, lng: -0.12 }, slimVenue: {} }));
    await expect(loadPubComparison({ ...request, venueIds: ["venue-old", "venue-a"] }, undefined)).rejects.toMatchObject({ status: 400 });
  });

  it("does not compare a private club or an unknown venue", async () => {
    data.lookup.mockResolvedValue({ status: "found", canonicalId: "venue-a", venue: { id: "venue-a", name: "Members Only Club", kind: "pub" }, slimVenue: {} });
    await expect(loadPubComparison(request, undefined)).rejects.toMatchObject({ status: 404 });
    data.lookup.mockResolvedValue({ status: "unknown", canonicalId: "venue-a" });
    await expect(loadPubComparison(request, undefined)).rejects.toMatchObject({ status: 404 });
  });

  it("refuses an unlisted meeting point before reading venues or routing", async () => {
    await expect(loadPubComparison({ ...request, meetingPointId: "my-home" }, undefined)).rejects.toMatchObject({ status: 400 });
    expect(data.lookup).not.toHaveBeenCalled();
    expect(data.route).not.toHaveBeenCalled();
  });

  it("retains a complete price answer when walking directions are unavailable", async () => {
    const result = await loadPubComparison({ ...request, meetingPointId: "big-ben" }, undefined);
    expect(result.venues[0]?.totalPence).toBe(500);
    expect(result.venues[0]?.walk).toMatchObject({ status: "unavailable", minutes: null, method: null });
    expect(data.reserve).not.toHaveBeenCalled();
    expect(data.route).not.toHaveBeenCalled();
  });

  it("uses cached street geometry and the same walking pace without spending provider quota", async () => {
    data.cached.mockResolvedValue([[-0.1246, 51.5007], [-0.1246, 51.5047], [-0.12, 51.51]]);
    const result = await loadPubComparison({ ...request, meetingPointId: "big-ben" }, undefined);
    expect(result.venues[0]?.walk).toMatchObject({ status: "routed", method: "ors", timing: "shared-walking-pace" });
    expect(result.venues[0]?.walk.minutes).toBeGreaterThan(0);
    expect(data.reserve).not.toHaveBeenCalled();
    expect(data.route).not.toHaveBeenCalled();
  });

  it("reserves provider quota before at most one route per selected pub", async () => {
    data.key.mockReturnValue("test-only");
    data.route.mockResolvedValue([[-0.1246, 51.5007], [-0.12, 51.51]]);
    const result = await loadPubComparison({ ...request, venueIds: ["venue-a", "venue-b", "venue-c"], meetingPointId: "big-ben" }, undefined);
    expect(result.venues).toHaveLength(3);
    expect(data.reserve).toHaveBeenCalledTimes(3);
    expect(data.route).toHaveBeenCalledTimes(3);
  });

  it("keeps missing walking comparisons when the provider budget is exhausted", async () => {
    data.key.mockReturnValue("test-only");
    data.reserve.mockResolvedValue(null);
    const result = await loadPubComparison({ ...request, meetingPointId: "big-ben" }, undefined);
    expect(result.venues[0]?.walk.minutes).toBeNull();
    expect(data.route).not.toHaveBeenCalled();
  });
});
