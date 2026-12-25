import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { rankDestinationVenues } from "@/lib/destinationRanking";
import { comparableVenuePint } from "@/lib/comparableVenuePint";
import { rankConciergeVenues, type ConciergeVenue } from "@/lib/concierge/rank";
import { buildLondonCollageAreaPrices, LONDON_COLLAGE_PHOTOS } from "@/lib/landingLondonCollage";
import { groupVenuePrices, type Venue, type VenuePrice } from "@/lib/venues";
import { defined } from "@/__tests__/helpers/defined";
import { boroughsWithPrices, pricedWithinWalk, rankBoroughCheapest, rankCityCheapest, rankNearMe, venueToPricedPoint } from "@/lib/nearMeAnswer";
import { nearPintRows } from "@/lib/nearCheapestAnything";
import { pinsToSlimVenues, slimVenueToPin } from "@/lib/slimPins";
import { buildMapVenueListModel, mapVenueListCheapest } from "@/lib/mapVenueList";
import { mapSplitListPrice } from "@/lib/mapSplitList";
import { cheapestDrinksNearPoint } from "@/lib/areaButton";
import { isSourcedPint } from "@/scripts/build_last_orders_pack.mjs";
import { selectCheapPintPing } from "@/lib/cheapPintPingSelect.server";
import { bundlePricesForCategory, parseUkPriceBundleRows, type UkPriceBundleRow } from "@/lib/ukPriceBundle";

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

  it.each([
    [undefined, 3], ["pint", 3], ["Pint", 3], ["568ml", 3], ["568 ml", 3],
    ["half pint", 6], ["bottle", 6], ["330ml", 6], ["175ml", 6], ["Carafe", 6],
  ])("takes a bundle serving %s as the pub's figure only when it is a pint", (servingSize, figureGbp) => {
    const row: UkPriceBundleRow = { venueId: "bundle", name: "Bundle", category: "beer", priceGbp: 3, lane: "site-harvest", standing: "listed", sourceUrl: "https://pub.example/menu", publisher: "Pub", observedAt: "2026-10-01", basis: null, sampleSize: null, drinkLabel: "Lager", ...(typeof servingSize === "string" ? { servingSize } : {}) };
    const pub = { ...venue("bundle", 6), bundlePrices: bundlePricesForCategory(parseUkPriceBundleRows([row]), "beer") };
    expect(mapSplitListPrice(pub, undefined)).toMatchObject({ figure: `£${figureGbp.toFixed(2)}`, observed: true, rankGbp: figureGbp });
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
