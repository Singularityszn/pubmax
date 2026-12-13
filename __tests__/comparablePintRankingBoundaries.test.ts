import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

import { rankDestinationVenues } from "@/lib/destinationRanking";
import { comparableVenuePint } from "@/lib/comparableVenuePint";
import { rankConciergeVenues, type ConciergeVenue } from "@/lib/concierge/rank";
import { buildLondonCollageAreaPrices, LONDON_COLLAGE_PHOTOS } from "@/lib/landingLondonCollage";
import { tonightCheapestAnswer, type TonightCheapestCandidate } from "@/lib/tonightAnswers";
import { groupVenuePrices, type Venue, type VenuePrice } from "@/lib/venues";
import { defined } from "@/__tests__/helpers/defined";
import { boroughsWithPrices, pricedWithinWalk, rankBoroughCheapest, rankCityCheapest, rankNearMe, venueToPricedPoint } from "@/lib/nearMeAnswer";
import { nearPintRows } from "@/lib/nearCheapestAnything";
import { pinsToSlimVenues, slimVenueToPin } from "@/lib/slimPins";
import { buildMapVenueListModel, mapVenueListCheapest } from "@/lib/mapVenueList";
import { buildMapSplitListGroups, mapSplitListPrice } from "@/lib/mapSplitList";
import { cheapestDrinksNearPoint } from "@/lib/areaButton";
import { isSourcedPint } from "@/scripts/build_last_orders_pack.mjs";
import { selectCheapPintPing } from "@/lib/cheapPintPingSelect.server";
import { loadConciergeVenues } from "@/lib/concierge/venues.server";
import { rowsFromSlimPayload } from "@/lib/slimPayload";
import { readCityVenueIndex } from "@/lib/venueIndex";
import { getCity } from "@/lib/cities";
import { loadSlimVenuesFromPath, type SlimVenue } from "@/lib/venuesSlim";
import { mergePriceUpdates } from "@/lib/priceUpdates";
import { bundlePricesForCategory, parseUkPriceBundleRows, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { mergeLazyDetailPins } from "@/lib/lazyVenueDetail";
import { pintFactStats } from "@/lib/pintFacts";
import { PINT_DATASET_TEST_NOW } from "@/__tests__/helpers/pintDatasetClock";
import { priceRowReadDay } from "@/lib/priceReadDay.mjs";
import { isLivePriceRow } from "@/lib/priceRowEligibility.mjs";


const NOW = new Date("2026-11-01T12:00:00Z");
const evidence = { priceSource: "Pub menu", priceObservedAt: "2026-10-01" };
const rejected = [
  { anchorLabel: "Half pint house lager" },
  { priceSource: undefined },
  { cheapestPrice: 0 },
  { cheapestPrice: Number.NaN },
  { cheapestPint: "BOTTLED BEER" },
  { cheapestPint: "Half pint lager" },
  { cheapestPint: "Half-pint lager" },
  { cheapestPint: "half_pint lager" },
  { cheapestPint: "2 halves of stout" },
  { measure: "bottle" },
];
const anyDate = [
  { priceObservedAt: undefined },
  { priceObservedAt: "2026-01" },
  { priceObservedAt: "2026-02-30" },
  { priceObservedAt: "2027-01-01" },
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function venue(id: string, price: number, extra: Partial<Venue> = {}): Venue {
  return {
    id, name: id, latitude: 51.5136, longitude: -0.1365,
    primaryBorough: "Westminster", cheapestPrice: price,
    prices: [{ price_gbp: price, pub_url: "https://pub.example/menu", scraped_at_values: "2026-10-01" }],
    ...evidence, ...extra,
  } as Venue;
}

function concierge(id: string, extra: Partial<ConciergeVenue> = {}): ConciergeVenue {
  return {
    id, name: id, area: "Soho", lat: 51.5136, lng: -0.1365,
    cheapestPrice: 5, ...evidence,
    amenities: { beerGarden: false, cocktails: false, food: false, liveSports: false, liveMusic: false },
    nearWater: false, hasStory: false, canonical: true, ...extra,
  };
}

describe("the captain's comparable-pint contract at ranking boundaries", () => {
  it.each(rejected)("Tonight refuses %j for both position and remembered-area answers", (change) => {
    const near = { lat: 51.5136, lng: -0.1365 };
    const nearby: TonightCheapestCandidate[] = [
      { id: "rejected", name: "Rejected", ...near, cheapestPrice: 2.49, ...evidence, ...change },
      { id: "pint", name: "Pint", ...near, cheapestPrice: 5, ...evidence },
    ];
    for (const location of [{ origin: near, patch: null }, { origin: null, patch: { label: "Soho", near } }]) {
      expect(tonightCheapestAnswer({ ...location, nearby, cityRows: [] })).toMatchObject({ venueId: "pint", priceGbp: 5 });
      expect(tonightCheapestAnswer({ ...location, nearby: nearby.slice(0, 1), cityRows: [] })).toBeNull();
    }
  });

  it.each(anyDate)("Tonight and Near me keep a sourced pint dated %j", (change) => {
    const near = { lat: 51.5136, lng: -0.1365 };
    const nearby: TonightCheapestCandidate[] = [
      { id: "dated", name: "Dated", ...near, cheapestPrice: 2.49, ...evidence, ...change },
      { id: "pint", name: "Pint", ...near, cheapestPrice: 5, ...evidence },
    ];
    expect(tonightCheapestAnswer({ origin: near, patch: null, nearby, cityRows: [] })).toMatchObject({ venueId: "dated", priceGbp: 2.49 });
    const points = [venue("dated", 2.49, { ...change, prices: [] }), venue("pint", 5)].map(venueToPricedPoint);
    expect(rankCityCheapest(points).map((card) => card.id)).toEqual(["dated", "pint"]);
  });

  it.each(rejected)("concierge gives no pint-price advantage to %j and keeps the pub discoverable", (change) => {
    const invalid = concierge("rejected", { cheapestPrice: 2.49, ...change });
    for (const { budget, pintScore, refusedScore } of [
      { budget: {}, pintScore: 4, refusedScore: 1 },
      { budget: { maxPintPrice: 6 }, pintScore: 12, refusedScore: -1 },
    ]) {
      const intent = { mood: [], groupSize: 2, ...budget };
      const rows = rankConciergeVenues([invalid, concierge("pint")], intent);
      expect(rows.map((row) => row.venue.id)).toEqual(["pint", "rejected"]);
      expect(rows[0]?.score).toBe(pintScore);
      expect(rows[1]?.score).toBe(refusedScore);
      expect(rows[1]?.reasons).toEqual([]);
    }
  });

  it.each(rejected)("photo prices refuse %j", (change) => {
    const venues = [venue("rejected", 2.49, { ...change, prices: [] }), venue("pint", 5)];
    const photo = { ...defined(LONDON_COLLAGE_PHOTOS[0]), area: "test", spot: [51.5136, -0.1365] as const };
    expect(buildLondonCollageAreaPrices(venues, [photo])).toMatchObject({ test: { cheapestPrice: 5, pubName: "pint", pubCount: 1 } });
    expect(venues[0]?.cheapestPrice).toBe(change.cheapestPrice ?? 2.49);
  });

  it.each(["2026-01", "2026-02-30", "2026-02-30T12:00:00Z", "2027-01-01"])("retains a venue with original date %s and keeps its comparable pint", (scraped_at_values) => {
    const [pub] = groupVenuePrices([{
      pub_name: "The Test Arms", address: "1 Test Street", latitude: 51.5, longitude: -0.1,
      primary_borough: "Camden", pint_name: "Lager", price_gbp: 3,
      pub_url: "https://pub.example/menu", scraped_at_values,
    } as VenuePrice]);
    expect(pub).toMatchObject({ name: "The Test Arms", cheapestPrice: 3 });
    expect(defined(pub).prices[0]?.scraped_at_values).toBe(scraped_at_values);
    expect(comparableVenuePint(defined(pub))).toBe(3);
  });

  it.each(rejected)("Near me projections refuse %j across all answer modes", (change) => {
    const points = [venue("rejected", 2.49, { ...change, prices: [] }), venue("pint", 5)].map(venueToPricedPoint);
    expect(rankNearMe(51.5136, -0.1365, points).cards.map((card) => card.id)).toEqual(["pint"]);
    expect(rankBoroughCheapest(points, "Westminster").map((card) => card.id)).toEqual(["pint"]);
    expect(rankCityCheapest(points).map((card) => card.id)).toEqual(["pint"]);
    expect(boroughsWithPrices(points.slice(0, 1))).toEqual([]);
    expect(pricedWithinWalk(51.5136, -0.1365, points)).toEqual([5]);
    expect(nearPintRows(points).map((row) => row[0])).toEqual(["pint"]);
    expect(points).toHaveLength(2);
  });

  it.each(["BOTTLED BEER", "Half pint lager", "Half-pint lager", "half_pint lager", "2 halves of stout", "330ml Lager"])("keeps a listed %s visible through slim pins and map answers", (cheapestPint) => {
    const rows = [
      { id: "rejected", name: "Rejected", lat: 51.5136, lng: -0.1365, cheapestPrice: 2.49, cheapestPint, borough: "Westminster", ...evidence },
      { id: "pint", name: "Pint", lat: 51.5136, lng: -0.1365, cheapestPrice: 5, cheapestPint: "Lager", borough: "Westminster", ...evidence },
    ];
    const pins = rows.map(slimVenueToPin);
    const restored = pinsToSlimVenues(pins).map(slimVenueToPin);
    for (const pubs of [pins, restored]) {
      expect(mapVenueListCheapest(pubs)?.venue.id).toBe("pint");
      expect(buildMapVenueListModel(pubs, null, 10, null, "Pint", "ready", "cheapest").rows.map((row) => row.id)).toEqual(["pint", "rejected"]);
      expect(cheapestDrinksNearPoint([-0.1365, 51.5136], pubs).map((row) => row.id)).toEqual(["pint", "rejected"]);
      expect(mapSplitListPrice(defined(pubs[0]), undefined)).toMatchObject({ rankGbp: null });
      expect(mapSplitListPrice(defined(pubs[1]), undefined)).toMatchObject({ rankGbp: 5 });
      expect(pubs[0]).toMatchObject({ cheapestPrice: 2.49, cheapestPint });
    }
    expect(isSourcedPint(defined(rows[0]))).toBe(false);
    expect(isSourcedPint(defined(rows[1]))).toBe(true);
  });

  it("never lets a bottle at the same price stand in for the pint", () => {
    const [pub] = groupVenuePrices([
      { pub_name: "Test", address: "1 Test Street", latitude: 51.5136, longitude: -0.1365, primary_borough: "Westminster", pint_name: "BOTTLED BEER", price_gbp: 3, pub_url: "https://pub.example/menu", scraped_at_values: "2026-10-01" } as VenuePrice,
      { pub_name: "Test", address: "1 Test Street", latitude: 51.5136, longitude: -0.1365, primary_borough: "Westminster", pint_name: "Lager", price_gbp: 3, pub_url: "https://pub.example/menu", scraped_at_values: "2026-10-02" } as VenuePrice,
    ]);
    expect(pub).toMatchObject({ cheapestPrice: 3, cheapestPint: "Lager" });
    expect(comparableVenuePint(defined(pub))).toBe(3);
    expect(rankCityCheapest([venueToPricedPoint(defined(pub))]).map((row) => row.id)).toEqual([defined(pub).id]);
  });

  it("ranks the Brownswood by its listed pint and keeps its bottled mixer out of the beer price", () => {
    vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
    const venueId = "venue-1vse4lh";
    const rows = parseUkPriceBundleRows(JSON.parse(readFileSync("public/data/uk_prices/rows.json", "utf8")))
      .filter((row) => row.venueId === venueId);
    expect(rows).toContainEqual(expect.objectContaining({ category: "soft-drink", drinkLabel: "Tonic, Slim Tonic, Ginger Ale / Beer", priceGbp: 2.6, servingSize: "bottle" }));
    const pub = { ...venue(venueId, 6), bundlePrices: bundlePricesForCategory(rows, "beer") };
    expect(mapSplitListPrice(pub, undefined)).toMatchObject({ figure: "£4.90", observed: true, rankGbp: 4.9 });
    const groups = buildMapSplitListGroups({ venues: [pub, venue("pint", 5)], basePubs: [], restaurants: [], dropSignals: new Map(), viewportCenter: null, reader: null, sort: "cheapest" });
    expect(groups.venues.map((row) => row.id)).toEqual([venueId, "pint"]);
    expect(groups.total).toBe(2);
  });

  it.each([
    [undefined, 3], ["pint", 3], ["Pint", 3], ["568ml", 3], ["568 ml", 3],
    ["half pint", 6], ["bottle", 6], ["330ml", 6], ["175ml", 6], ["Carafe", 6],
  ])("takes a bundle serving %s as the pub's figure only when it is a pint", (servingSize, figureGbp) => {
    const row: UkPriceBundleRow = { venueId: "bundle", name: "Bundle", category: "beer", priceGbp: 3, lane: "site-harvest", standing: "listed", sourceUrl: "https://pub.example/menu", publisher: "Pub", observedAt: "2026-10-01", basis: null, sampleSize: null, drinkLabel: "Lager", ...(typeof servingSize === "string" ? { servingSize } : {}) };
    const pub = { ...venue("bundle", 6), bundlePrices: bundlePricesForCategory(parseUkPriceBundleRows([row]), "beer") };
    expect(mapSplitListPrice(pub, undefined)).toMatchObject({ figure: `£${figureGbp.toFixed(2)}`, observed: true, rankGbp: figureGbp });
  });

  it("keeps the published Red Lion eligible before and after its detail loads", () => {
    vi.setSystemTime(PINT_DATASET_TEST_NOW);
    const published = JSON.parse(readFileSync("public/data/venues_slim.json", "utf8")) as { rows: SlimVenue[] };
    const slim = slimVenueToPin(defined(published.rows.find((row) => row.id === "venue-1iyj2h1")));
    const artifact = defined(readFileSync("data/generated/venue_details.jsonl", "utf8").trim().split("\n")
      .map((line) => JSON.parse(line) as { id: string; rows: VenuePrice[] }).find((row) => row.id === slim.id));
    const detail = defined(groupVenuePrices(artifact.rows)[0]);
    const hydrated = defined(mergeLazyDetailPins([slim], new Map([[detail.id, detail]]))[0]);
    expect(hydrated.priceSource).toBeUndefined();
    const selected = defined(artifact.rows.find((row) => isLivePriceRow(row) && row.price_gbp === 5));
    expect(hydrated.priceObservedAt).toBe(priceRowReadDay(selected));
    for (const pub of [slim, detail, hydrated]) {
      expect(comparableVenuePint(pub)).toBe(5);
      expect(mapSplitListPrice(pub, undefined).rankGbp).toBe(5);
      expect(mapVenueListCheapest([pub])?.venue.id).toBe(slim.id);
      expect(cheapestDrinksNearPoint([slim.longitude, slim.latitude], [pub]).map((row) => row.id)).toEqual([slim.id]);
      const points = [venueToPricedPoint(pub)];
      expect(rankNearMe(slim.latitude, slim.longitude, points).cards.map((row) => row.id)).toEqual([slim.id]);
      expect(rankBoroughCheapest(points, "Bromley").map((row) => row.id)).toEqual([slim.id]);
      expect(rankCityCheapest(points).map((row) => row.id)).toEqual([slim.id]);
    }
  });

  it.each([
    { pub_url: undefined }, { pint_name: "Half-pint lager" }, { measure: "bottle" },
    { price_gbp: 6 },
  ])("never repairs incomplete selected full-row evidence %j with flat evidence", (change) => {
    const pub = venue("rejected", 3, { prices: [{ price_gbp: 3, pub_url: "https://pub.example/menu", scraped_at_values: "2026-10-01", pint_name: "Lager", ...change } as VenuePrice] });
    expect(comparableVenuePint(pub)).toBeNull();
    expect(rankCityCheapest([venueToPricedPoint(pub)])).toEqual([]);
    const nonPint = "pint_name" in change || "measure" in change;
    expect(mapSplitListPrice(pub, undefined).figure).toBe(nonPint ? null : "£3.00");
  });

  it("uses the full row's evidence and serving instead of stale flat fields", () => {
    const pub = venue("pint", 5, { priceSource: undefined, priceObservedAt: "2026-02-30", cheapestPint: "Half-pint lager", measure: "bottle" });
    expect(comparableVenuePint(pub)).toBe(5);
    expect(venueToPricedPoint(pub)).toMatchObject({ priceSource: "pub.example", priceObservedAt: "2026-10-01T00:00:00.000Z" });
    expect(rankCityCheapest([venueToPricedPoint(pub)]).map((row) => row.id)).toEqual(["pint"]);
    expect(pintFactStats([pub], "Test", "test")).toMatchObject({ minGbp: 5, minObservedAt: "2026-10-01T00:00:00.000Z", maxGbp: 5, maxObservedAt: "2026-10-01T00:00:00.000Z" });
  });

  it("gives the published TânVân bottle no pint price and still refuses a bottle pin in server and map answers", async () => {
    vi.setSystemTime(PINT_DATASET_TEST_NOW);
    const published = JSON.parse(readFileSync("public/data/venues_slim.json", "utf8")) as { rows: SlimVenue[] };
    const tanVan = defined(published.rows.find((row) => row.id === "venue-16crofi"));
    expect(tanVan.cheapestPrice).toBeNull();
    expect(tanVan.cheapestPint).toBeUndefined();
    const bottle: SlimVenue = { ...tanVan, cheapestPrice: 5, cheapestPint: "BOTTLED BEER", priceSource: "Pint Prices", priceObservedAt: "2026-11-09" };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ rows: [bottle, { ...bottle, id: "measure-only", cheapestPint: "Lager", measure: "bottle" }] }))));
    const loadedRows = await loadSlimVenuesFromPath("/data/comparable-pint-regression.json");
    const normalized = defined(loadedRows[0]);
    expect(normalized).toMatchObject({ cheapestPrice: 5, cheapestPint: "BOTTLED BEER" });
    expect(comparableVenuePint(slimVenueToPin(normalized))).toBeNull();
    expect(comparableVenuePint(slimVenueToPin(defined(loadedRows[1])))).toBeNull();
    const pint = { ...bottle, id: "pint", name: "Pint", cheapestPrice: 6, cheapestPint: "Lager" };
    const points = [bottle, pint].map(slimVenueToPin).map(venueToPricedPoint);
    expect(rankNearMe(bottle.lat, bottle.lng, points).cards.map((row) => row.id)).toEqual(["pint"]);
    expect(tonightCheapestAnswer({ origin: { lat: bottle.lat, lng: bottle.lng }, patch: null, nearby: [bottle, pint], cityRows: [] })).toMatchObject({ venueId: "pint" });
    expect(isSourcedPint(bottle)).toBe(false);
    const index = await readCityVenueIndex(getCity("london"));
    const indexed = defined(index?.get(bottle.id)).slimVenue;
    expect(indexed.cheapestPrice).toBeNull();
    expect(comparableVenuePint(slimVenueToPin(indexed))).toBeNull();
    const loaded = defined((await loadConciergeVenues("london")).find((row) => row.id === bottle.id));
    expect(loaded.cheapestPrice).toBeNull();
    expect(rankConciergeVenues([loaded, concierge("pint", { cheapestPrice: 6 })], { mood: [], groupSize: 2 })[0]?.venue.id).toBe("pint");
  });

  it("lets Pal and Plan hold a listed pint however old it is", async () => {
    const shipped = rowsFromSlimPayload(JSON.parse(readFileSync("public/data/venues_slim.json", "utf8"))) as SlimVenue[];
    const listed = defined(shipped.find((row) => row.cheapestPrice !== null && row.kind === undefined && !row.anchorLabel && row.priceObservedAt));
    const loaded = (await loadConciergeVenues("london")).find((row) => row.id === listed.id);
    expect(loaded?.cheapestPrice).toBe(listed.cheapestPrice);
  });

  it("keeps a corroborated pint separate from an old bottle's serving and evidence", () => {
    const pub = venue("pint", 4, {
      cheapestPint: "Lager", measure: "bottle", anchorLabel: "Bottle",
      latestContributorPrice: 4, latestContributorAt: "2026-10-31T12:00:00Z",
      prices: [{ price_gbp: 5, pint_name: "BOTTLED BEER" } as VenuePrice],
    });
    expect(comparableVenuePint(pub)).toBe(4);
    expect(venueToPricedPoint(pub)).toMatchObject({ priceSource: "Corroborated Pint Drop", priceObservedAt: "2026-10-31T12:00:00Z" });
    expect(rankCityCheapest([venueToPricedPoint(pub)]).map((row) => row.id)).toEqual(["pint"]);
  });

  it("uses a sourced pint update's own evidence instead of the replaced baseline serving", () => {
    const baseline = venue("pint", 5, { cheapestPint: "BOTTLED BEER", measure: "bottle", latestContributorAt: null });
    const [updated] = mergePriceUpdates([baseline], [{ venueKey: "test", price: 4, source: { label: "Fresh menu", url: "https://pub.example/menu" }, observedAt: "2026-10-31" }], () => "test");
    expect(comparableVenuePint(defined(updated))).toBe(4);
    const point = venueToPricedPoint(defined(updated));
    expect(point).toMatchObject({ priceSource: "Fresh menu", priceObservedAt: "2026-10-31", cheapestPrice: 4 });
    expect(rankCityCheapest([point]).map((row) => row.id)).toEqual(["pint"]);
  });

  it.each([
    { cheapestPint: "BOTTLED BEER" },
    { measure: "bottle" },
  ])("ping selection refuses %j from the selected legacy record", async (change) => {
    const invalid = venue("rejected", 2.49, {
      priceSource: undefined, priceObservedAt: undefined,
      prices: [{ price_gbp: 2.49, pint_name: change.cheapestPint ?? "Lager", measure: "measure" in change ? change.measure : undefined, scraped_at_values: "scraped_at_values" in change ? change.scraped_at_values : "2026-10-01", pub_url: "https://pub.example/menu" } as VenuePrice],
    });
    const result = await selectCheapPintPing("profile:test", "account-test", {
      nightAreaForAccount: async () => "piccadilly-soho",
      listPricedVenues: async () => [invalid, venue("pint", 5)],
    });
    expect(result).toMatchObject({ venueId: "pint", priceLabel: "£5.00" });
  });
});


it("destination ranking never borrows a pint price for a coffee or alcohol-free lens", () => {
  const pub = { ...venue("pub", 5), amenities: { food: false, cocktails: false, beerGarden: false, liveSports: false, liveMusic: false }, curation: {}, hasStory: false } as Venue;
  for (const category of ["coffee", "af"] as const) {
    const ranked = rankDestinationVenues({
      destination: { kind: "area", slug: "piccadilly-soho", name: "Soho", center: [-0.1365, 51.5136] },
      venues: [pub], radiusKm: 1, mood: "quiet", lensPrices: new Map(), drinkLabel: category, lensStatus: "ready",
    });
    expect(ranked[0]?.price).toBeNull();
    expect(ranked[0]?.reasons).toContain("Quietness not checked");
    expect(ranked[0]?.distanceLabel).toContain("Soho centre");
  }
});
