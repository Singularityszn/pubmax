import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/cheapestPintFreshness", () => ({ recentCheapestPintPrice: () => () => true }));
vi.mock("@/lib/priceRowEligibility.mjs", () => ({ isLivePintPriceRow: () => true, isLivePintBundleRow: () => true }));
const bundleRows = vi.hoisted(() => [
  { category: "wine", venueId: "venue-0", standing: "listed", name: "Pub 0", sourceUrl: "https://example.com", observedAt: "2026-12-01T10:00:00Z", drinkLabel: "Wine", servingSize: "175ml", priceGbp: 5 },
  { category: "wine", venueId: "venue-0", standing: "listed", name: "Pub 0", sourceUrl: "https://example.com", observedAt: "2026-12-01T15:00:00Z", drinkLabel: "Wine", servingSize: "175ml", priceGbp: 8 },
  { category: "wine", venueId: "venue-1fabngq", standing: "listed", name: "Closed Pub", sourceUrl: "https://example.com", observedAt: "2026-12-01T15:00:00Z", drinkLabel: "Wine", servingSize: "175ml", priceGbp: 1 },
]);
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
    if (file.endsWith("venues_slim.json")) return JSON.stringify({ rows: [...Array.from({ length: 20 }, (_, i) => ({ id: `venue-${i}`, name: `Pub ${i}`, borough: "Camden", lat: i, lng: i })), { id: "venue-1fabngq", name: "Closed Pub", borough: "Camden", lat: 21, lng: 21 }, { id: "venue-soho", name: "New Name", borough: "Westminster", lat: 51.512, lng: -0.132 }] });
    if (file.endsWith("pint_prices_app_dataset.json")) return JSON.stringify([...Array.from({ length: 21 }, (_, i) => ({ app_price_id: `price-${i}`, pub_name: `Pub ${i}`, pint_name: "Lager", price_gbp: 3 + i / 100, latitude: i, longitude: i, primary_borough: "Camden", pub_url: "https://example.com", scraped_at_values: "2026-12-01", has_individual_pub_page_row: true })), { app_price_id: "closed", pub_name: "Closed Pub", pint_name: "Lager", price_gbp: 1, latitude: 21, longitude: 21, primary_borough: "Camden", pub_url: "https://example.com", scraped_at_values: "2026-12-01", has_individual_pub_page_row: true }]);
    return "[]";
  },
}));

import { loadLandingPourLanes } from "@/lib/landingPourSnapshot.server";
import { buildPourMapHref, buildPourPlanHref, pourPlanStopsForLaneChange } from "@/lib/landingPourLinks";
import { countPourPubs, pickPourPreview, snapPourBudget } from "@/lib/landingPourData";

describe("landing pour snapshot", () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date("2026-12-05T18:00:00Z")); });
  afterEach(() => vi.useRealTimers());
  it("uses the latest observation within a day for the drink budget", async () => {
    const wine = (await loadLandingPourLanes()).find((lane) => lane.id === "wine")!;
    expect(wine.rows[0]?.pricePence).toBe(800);
  });

  it("counts all mapped venues, including those outside the sample, and excludes unmatched venues", async () => {
    const beer = (await loadLandingPourLanes())[0]!;
    expect(beer.rows.length).toBeLessThan(20);
    expect(beer.rows.every((row) => row.venueId)).toBe(true);
    expect(countPourPubs(beer.priceHistogram, 310)).toBe(11);
    expect(countPourPubs(beer.priceHistogram, 320)).toBe(20);
    expect(beer.boroughMinPence.Camden).toBe(300);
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

describe("landing pour preview rows", () => {
  const row = (pub: string, drink: string, pricePence: number) => ({ pub, drink, pricePence });

  it("shows four pubs with varied drinks, cheapest first", () => {
    const rows = [
      row("Moon", "Bud Light", 199), row("Moon", "Bud Light", 199), row("Moon", "Bud Light", 199), row("Oak", "Bud Light", 199),
      row("Swan", "Carling", 258), row("Hand", "Carlsberg, Pint", 310), row("Bell", "Carlsberg", 320), row("Crown", "Stout", 340),
    ];
    expect(pickPourPreview(rows)).toEqual([rows[0], rows[4], rows[5], rows[7]]);
  });

  it("keeps branches as separate rows when a budget reaches nothing else", () => {
    const rows = [row("Moon", "Bud Light", 199), row("Moon", "Bud Light", 199), row("Oak", "Bud Light", 199)];
    expect(pickPourPreview(rows)).toEqual(rows);
  });

  it("treats a diet mark as the same drink", () => {
    const rows = [row("A", "Flat White", 220), row("B", "Flat White, Cup", 300), row("C", "Flat White", 310), row("D", "Flat White", 320), row("E", "Flat White (V)", 350)];
    expect(pickPourPreview(rows)).toEqual(rows.slice(0, 4));
  });

  it("sends the varied pubs with their places when one chain fills the cheapest price", async () => {
    chain.on = true;
    try {
      const beer = (await loadLandingPourLanes())[0]!;
      const shown = pickPourPreview(beer.rows);
      expect(shown.map((item) => item.venueId)).toEqual(["moon-0", "oak", "yew", "zed"]);
      expect(shown.every((item) => item.point)).toBe(true);
    } finally {
      chain.on = false;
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
  it("snaps budgets to ten pence before handing them to the map", () => {
    expect(snapPourBudget(505)).toBe(510);
    expect(buildPourMapHref("beer", 505)).toContain("max=5.10");
  });

  it.each([
    ["wine", "wine", undefined],
    ["cocktail", "cocktail", undefined],
    ["af", "alcohol-free", "mocktail"],
    ["coffee", "coffee", "coffee"],
  ] as const)("keeps the %s drink and its budget in the selected stops handoff", (lane, category, style) => {
    const href = new URL(buildPourPlanHref([
      { id: "greyhound", venueId: "venue-1ynmd1u", pricePence: 220, drink: "Flat White", pub: "The Greyhound", borough: "Sutton" },
      { id: "coopers", venueId: "venue-uwqipn", pricePence: 350, drink: "Flat White", pub: "The Jolly Coopers", borough: "Kingston upon Thames" },
    ], lane, 570), "https://pubmaxxing.com");
    expect(href.searchParams.get("mode")).toBe("build");
    expect(href.searchParams.get("pubs")).toBe("venue-1ynmd1u,venue-uwqipn");
    expect(href.searchParams.get("drink")).toBe(category);
    expect(href.searchParams.get("drinkMax")).toBe("5.70");
    expect(href.searchParams.get("alt")).toBe(style ?? null);
  });

  it("clears selected stops when the Pour tab changes drink lanes", () => {
    const stops = [{ venueId: "greyhound" }];
    expect(pourPlanStopsForLaneChange(stops, "coffee", "coffee")).toBe(stops);
    expect(pourPlanStopsForLaneChange(stops, "coffee", "beer")).toEqual([]);
  });

  it("counts every pub at or below the cap, including prices between steps", () => {
    expect(countPourPubs({ 300: 2, 310: 3, 320: 1 }, 310)).toBe(5);
    expect(countPourPubs({ 300: 2, 310: 3, 320: 1 }, 300)).toBe(2);
  });
});
