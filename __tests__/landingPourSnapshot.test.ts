import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/cheapestPintFreshness", () => ({ recentCheapestPintPrice: () => () => true }));
vi.mock("@/lib/priceRowEligibility.mjs", () => ({ isLivePintPriceRow: () => true, isLivePintBundleRow: () => true }));
const bundleRows = vi.hoisted(() => [
  { category: "wine", venueId: "venue-0", standing: "listed", name: "Pub 0", sourceUrl: "https://example.com", observedAt: "2026-12-01T10:00:00Z", drinkLabel: "Wine", servingSize: "175ml", priceGbp: 5 },
  { category: "wine", venueId: "venue-0", standing: "listed", name: "Pub 0", sourceUrl: "https://example.com", observedAt: "2026-12-01T15:00:00Z", drinkLabel: "Wine", servingSize: "175ml", priceGbp: 8 },
  { category: "wine", venueId: "venue-1fabngq", standing: "listed", name: "Closed Pub", sourceUrl: "https://example.com", observedAt: "2026-12-01T15:00:00Z", drinkLabel: "Wine", servingSize: "175ml", priceGbp: 1 },
]);
const atPub = vi.hoisted(() => (venueId: string, category: string, drinkLabel: string, servingSize: string, priceGbp: number) =>
  ({ category, venueId, standing: "listed", sourceUrl: "https://example.com", observedAt: "2026-12-01T15:00:00Z", drinkLabel, servingSize, priceGbp }));
// The map reads this index. Build it from the same rows, as scripts/build-nonbeer-listed-index.mjs does.
vi.mock("@/public/data/london-nonbeer-listed.json", async () => {
  const { selectListedPourObservations } = await import("@/lib/landingNonBeerEligibility");
  const rows = [
    ...bundleRows,
    atPub("venue-1", "beer", "Strongbow", "Half pint", 2), atPub("venue-1", "beer", "Strongbow", "Pint", 4.9),
    atPub("venue-2", "other", "Aspall Cyder", "500ml", 4), atPub("venue-3", "other", "Aspall Cyder", "Pint", 6),
    atPub("venue-4", "beer", "Strongbow", "Not stated", 4), atPub("venue-5", "beer", "Lager", "Pint", 3),
    atPub("venue-1", "wine", "Prosecco DOC", "200ml bottle", 4), atPub("venue-1", "wine", "Prosecco DOC", "125ml", 4.8),
    atPub("venue-2", "wine", "Prosecco DOC", "200ml", 4.5), atPub("venue-3", "wine", "Alcohol-free Prosecco", "glass", 3),
    atPub("venue-4", "wine", "House White", "125ml", 3), atPub("venue-5", "wine", "Prosecco DOC", "glass", 7),
    atPub("venue-1", "gin", "Gordon's", "Double", 4), atPub("venue-1", "gin", "Gordon's", "Single", 2.7),
    atPub("venue-2", "gin", "Gordon's & mixer", "Single", 4), atPub("venue-3", "gin", "Beefeater", "50ml", 4.5),
    atPub("venue-4", "gin", "Gordon's 0.0%", "25ml", 3), atPub("venue-5", "gin", "Sipsmith", "25ml", 5.2),
    atPub("venue-5", "gin", "Sipsmith FreeGlider", "25ml", 4.5), atPub("venue-6", "gin", "Tanqueray 0", "25ml", 3), atPub("venue-bar", "gin", "Gordon's", "25ml", 3),
    atPub("venue-1", "soft-drink", "Lemonade", "Jug", 4), atPub("venue-1", "soft-drink", "Lemonade", "Pint glass", 2),
    atPub("venue-2", "soft-drink", "Indian tonic water", "Bottle", 1), atPub("venue-3", "soft-drink", "Apple juice", "Cup", 0.7),
    atPub("venue-4", "soft-drink", "Still water", "750ml", 4), atPub("venue-5", "soft-drink", "Ginger beer", "330ml", 5.1),
  ] as never[];
  const venues = new Map(Array.from({ length: 20 }, (_, i) => [`venue-${i}`, { borough: "Camden" }]));
  venues.set("venue-1fabngq", { borough: "Camden" });
  venues.set("venue-bar", { borough: "Camden" });
  return { default: { prices: selectListedPourObservations(rows, venues, () => true) } };
});
vi.mock("@/lib/listedBeerPrices.server", () => ({ listedBeerPints: async (id: string) =>
  id === "guinness" ? [["venue-1", { name: "Guinness", priceGbp: 4.95 }], ["venue-2", { name: "Guinness", priceGbp: 5.1 }], ["venue-gone", { name: "Guinness", priceGbp: 3 }]] : null }));
vi.mock("@/lib/ukPriceBundle", () => ({ authoritativeBundleRows: (rows: unknown[]) => rows }));
vi.mock("@/lib/ukPriceBundle.server", () => ({ ukPriceBundleRowsByVenue: async () => ({
  status: "ready", byVenue: Map.groupBy(bundleRows, (row) => row.venueId),
}) }));
const chain = vi.hoisted(() => ({
  on: false,
  pubs: [
    ...[0, 1, 2, 3].map((i) => ({ id: `moon-${i}`, name: "Moon", drink: "Bud Light" })),
    { id: "oak", name: "Oak", drink: "Bud Light" },
    { id: "yew", name: "Yew", drink: "Ale" },
    { id: "zed", name: "Zed", drink: "Stout" },
  ].map((pub, i) => ({ ...pub, lat: 40 + i, lng: 40 + i })),
}));
const base = vi.hoisted(() => ({ pubs: [] as { id: string; name: string; lat: number; lng: number; kind: string; curatedVenueId?: string }[] }));
vi.mock("@/lib/ukBaseIndex", () => ({ ukBasePubsInBounds: async () => base.pubs }));
vi.mock("node:fs/promises", () => ({
  readFile: async (file: string) => {
    if (chain.on && file.endsWith("venues_slim.json")) return JSON.stringify({ rows: chain.pubs.map((pub) => ({ ...pub, borough: "Camden" })) });
    if (chain.on && file.endsWith("pint_prices_app_dataset.json")) return JSON.stringify(chain.pubs.map((pub) => ({ app_price_id: pub.id, pub_name: pub.name, pint_name: pub.drink, price_gbp: 3, latitude: pub.lat, longitude: pub.lng, primary_borough: "Camden", pub_url: "https://example.com", scraped_at_values: "2026-12-01", has_individual_pub_page_row: true })));
    if (file.endsWith("venues_slim.json")) return JSON.stringify({ rows: [...Array.from({ length: 20 }, (_, i) => ({ id: `venue-${i}`, name: `Pub ${i}`, borough: "Camden", lat: i, lng: i })), { id: "venue-1fabngq", name: "Closed Pub", borough: "Camden", lat: 21, lng: 21 }, { id: "venue-bar", name: "A Bar", kind: "bar", borough: "Camden", lat: 22, lng: 22 }, { id: "venue-soho", name: "New Name", borough: "Westminster", lat: 51.512, lng: -0.132 }] });
    if (file.endsWith("pint_prices_app_dataset.json")) return JSON.stringify([...Array.from({ length: 21 }, (_, i) => ({ app_price_id: `price-${i}`, pub_name: `Pub ${i}`, pint_name: "Lager", price_gbp: 3 + i / 100, latitude: i, longitude: i, primary_borough: "Camden", pub_url: "https://example.com", scraped_at_values: "2026-12-01", has_individual_pub_page_row: true })), { app_price_id: "closed", pub_name: "Closed Pub", pint_name: "Lager", price_gbp: 1, latitude: 21, longitude: 21, primary_borough: "Camden", pub_url: "https://example.com", scraped_at_values: "2026-12-01", has_individual_pub_page_row: true }]);
    return "[]";
  },
}));

import { loadLandingPourLanes } from "@/lib/landingPourSnapshot.server";
import { buildPourMapHref } from "@/lib/landingPourLinks";
import { countPourPubs, type PourLaneId } from "@/lib/landingPourData";
import type { ListedPourLane } from "@/lib/pourServing";
import index from "@/public/data/london-nonbeer-listed.json";

describe("landing pour snapshot", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-05T18:00:00Z")); });
  afterEach(() => vi.useRealTimers());
  it("uses the latest observation within a day for the drink budget", async () => {
    const wine = (await loadLandingPourLanes()).find((lane) => lane.id === "wine")!;
    expect(wine.rows.find((row) => row.venueId === "venue-0")?.pricePence).toBe(800);
  });

  it.each<[PourLaneId, number, number]>([["guinness", 1, 2], ["cider", 1, 2], ["prosecco", 1, 2], ["gin", 1, 2], ["soft", 1, 2]])(
    "counts the %s pubs the map lists and refuses other servings", async (id, atFive, total) => {
      const lane = (await loadLandingPourLanes()).find((item) => item.id === id)!;
      expect(countPourPubs(lane.priceHistogram, 500)).toBe(atFive);
      expect(countPourPubs(lane.priceHistogram, Infinity)).toBe(total);
      if (id === "guinness") return;
      // The map's limit drops the bar too: pourBudgetFilter.test.tsx.
      const listed = Object.entries((index.prices as Record<ListedPourLane, Record<string, { pricePence: number }>>)[id as ListedPourLane])
        .flatMap(([venueId, price]) => venueId === "venue-bar" ? [] : [price]);
      expect(listed.filter(({ pricePence }) => pricePence <= 500)).toHaveLength(atFive);
      expect(listed).toHaveLength(total);
    });

  it("counts all mapped venues, including those outside the sample, and excludes unmatched venues", async () => {
    const beer = (await loadLandingPourLanes())[0]!;
    expect(beer.rows.length).toBeLessThan(20);
    expect(beer.rows.every((row) => row.venueId)).toBe(true);
    expect(countPourPubs(beer.priceHistogram, 310)).toBe(11);
    expect(countPourPubs(beer.priceHistogram, 320)).toBe(20);
  });

  it("counts a London pub our curated list does not hold, once, and only as a pub", async () => {
    const at = { lat: 51.5033, lng: -0.1195 };
    base.pubs = [
      { id: "venue-uk-n1", name: "Extra Arms", kind: "pub", ...at },
      { id: "venue-uk-n2", name: "Extra Bar", kind: "bar", ...at },
      { id: "venue-uk-n3", name: "Curated Twin", kind: "pub", curatedVenueId: "venue-0", ...at },
      { id: "venue-uk-n4", name: "Old Name", kind: "pub", lat: 51.5122, lng: -0.132 },
      { id: "venue-uk-n5", name: "Paris Arms", kind: "pub", lat: 48.85, lng: 2.35 },
    ];
    const pint = { category: "beer", standing: "listed", name: "", sourceUrl: "https://example.com", observedAt: "2026-12-01T10:00:00Z", drinkLabel: "Lager", servingSize: "pint", priceGbp: 2.5 };
    const added = base.pubs.map(({ id, name }) => ({ ...pint, venueId: id, name }));
    bundleRows.push(...added);
    try {
      const beer = (await loadLandingPourLanes())[0]!;
      expect(beer.rows.filter((row) => row.venueId.startsWith("venue-uk-")).map(({ pub, borough }) => [pub, borough])).toEqual([["Extra Arms", "Lambeth"]]);
      expect(countPourPubs(beer.priceHistogram, Infinity)).toBe(21);
    } finally {
      base.pubs = [];
      bundleRows.splice(-added.length);
    }
  });
});

describe("landing pour budgets and counts", () => {
  it.each([["coffee", "coffee"], ["af", "alcohol-free"], ["wine", "wine"], ["cocktail", "cocktail"]] as const)("opens the named %s pub with the selected budget", (lane, category) => {
    const href = new URL(buildPourMapHref(lane, 300, "venue-1ynmd1u"), "https://pubmaxxing.com");
    expect(href.searchParams.get("drink")).toBe(category);
    expect(href.searchParams.get("drinkMax")).toBe("3.00");
    expect(href.searchParams.get("sel")).toBe("venue-1ynmd1u");
  });
});
