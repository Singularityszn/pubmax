import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { groupVenuePrices, type Venue, type VenuePrice } from "@/lib/venues";

const dataset = vi.hoisted(() => ({ venues: [] as Venue[] }));
vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-nonce": "test-nonce" }) }));
vi.mock("@/lib/pintPriceLandingDataset.server", () => ({
  loadPintPriceLandingVenues: async () => dataset.venues,
}));
vi.mock("@/lib/historic", () => ({ loadHistoricPubs: async () => [] }));
vi.mock("@/lib/areaNews.server", () => ({ loadAreaNews: async () => ({ status: "ready", entries: [] }) }));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/components/borough/BoroughPassportSlice", () => ({ default: () => null }));

import BoroughIndexPage from "@/app/borough/page";
import BoroughPage from "@/app/borough/[slug]/page";
import { boroughPubRowData } from "@/app/borough/[slug]/boroughPubRows.server";
import { resetBoroughIndexForTests } from "@/lib/boroughIndex.server";
import { listBoroughs } from "@/lib/boroughs";

function price(overrides: Partial<VenuePrice> = {}): VenuePrice {
  return {
    app_price_id: "test-first", pub_name: "The Selected Arms", address: "1 Test Street", latitude: 51.51, longitude: -0.13,
    primary_borough: "Westminster", boroughs_visible: "Westminster", pint_name: "Selected lager",
    price_gbp: 3.5, measure: "pint", pub_url: "https://first.example/menu",
    scraped_at_values: "2026-01-12", ...overrides,
  } as VenuePrice;
}

afterEach(() => {
  vi.useRealTimers();
});

beforeEach(() => {
  // A listed price is current for 180 days (lib/priceTier.ts). These fixtures were read in early 2026.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-03-01T12:00:00Z"));
  resetBoroughIndexForTests();
  dataset.venues = groupVenuePrices([
    price(),
    price({ app_price_id: "test-second", pint_name: "Equal-price cider", pub_url: "https://later.example/menu", scraped_at_values: "2026-02-12" }),
  ]);
});

describe("borough price evidence", () => {
  it.each([
    ["half pint", null],
    ["pint", "cheap"],
  ])("bands a listed %s read long ago only when it is a pint", (servingSize, band) => {
    const pub = { ...dataset.venues[0]!, cheapestPrice: null, prices: [],
      bundlePrices: { listed: { priceGbp: 3, sourceUrl: "https://example.com/menu", observedAt: "2025-01-12", publisher: null, drinkLabel: "Selected lager", servingSize } } };
    expect(boroughPubRowData(pub).price).toEqual({ label: "£3.00", variant: "current", band });
  });

  it("omits an unstated serving instead of inventing a pint measure", async () => {
    dataset.venues = groupVenuePrices([price({ measure: undefined })]);
    const document = new JSDOM(renderToStaticMarkup(await BoroughIndexPage())).window.document;
    const row = document.querySelector(".boroughRow")!;
    expect(row.textContent).toContain("£3.50");
    expect(row.textContent).toContain("Selected lager");
    expect(row.querySelector("time")).toBeNull();
  });

  it("keeps unknown evidence visible as unknown, and gives a half no pint price", async () => {
    dataset.venues = groupVenuePrices([
      price(),
      price({ app_price_id: "unknown", pub_name: "Unknown Arms", address: "2 Test Street", price_gbp: 2, measure: undefined, pub_url: "", scraped_at_values: "" }),
      price({ app_price_id: "later", pub_name: "Unknown Arms", address: "2 Test Street", pint_name: "Another lager", price_gbp: 2, pub_url: "https://borrowed.example/menu", scraped_at_values: "2026-02-12" }),
      price({ app_price_id: "half", pub_name: "Half Arms", address: "3 Test Street", price_gbp: 2.5, measure: "half" }),
    ]);
    const document = new JSDOM(renderToStaticMarkup(await BoroughPage({ params: Promise.resolve({ slug: "westminster" }) }))).window.document;
    const rows = Array.from(document.querySelectorAll(".boroughPubRows > li"));
    expect(rows.map((row) => row.querySelector(".rowListTitleLink")?.textContent)).toEqual(["The Selected Arms", "Half Arms", "Unknown Arms"]);
    const unknown = rows[2]!;
    expect(unknown.textContent).toContain("£2.00");
    expect(unknown.textContent).not.toContain("Serving not recorded");
    expect(unknown.textContent).not.toContain("Publisher not recorded");
    expect(unknown.textContent).not.toContain("Read date unavailable");
    expect(unknown.querySelector("time")).toBeNull();
    expect(unknown.querySelector('a[target="_blank"]')).toBeNull();
    expect(rows[1]!.textContent).toContain("No price");
    expect(rows[1]!.textContent).not.toContain("£2.50");
    expect(listBoroughs(dataset.venues)[0]?.cheapestGbp).toBe(3.5);
  });

  it("gives the real Bbar bottle no pint price and no pint band", async () => {
    const rows = JSON.parse(readFileSync("public/data/pint_prices_app_dataset.json", "utf8")) as VenuePrice[];
    const bbar = groupVenuePrices(rows).find((pub) => pub.id === "venue-1bw18uv")!;
    expect(bbar.name).toBe("Bbar");
    expect(bbar.cheapestPrice).toBeNull();
    expect(bbar.prices.map((row) => row.pint_name)).toEqual(["BOTTLED BEER"]);
    dataset.venues = [bbar, ...dataset.venues];
    const document = new JSDOM(renderToStaticMarkup(await BoroughPage({ params: Promise.resolve({ slug: "westminster" }) }))).window.document;
    const pubRows = Array.from(document.querySelectorAll(".boroughPubRows > li"));
    const bottle = pubRows.find((row) => row.querySelector(".rowListTitleLink")?.textContent === "Bbar")!;
    expect(bottle.textContent).toContain("No price");
    expect(bottle.textContent).not.toContain("£9.00");
    expect(bottle.querySelector(".priceBadge")).toBeNull();
    expect(pubRows[0]!.querySelector(".priceBadge")?.className).toMatch(/(?:^|\s)priceBand-/);
  });
});

it("prices a round from the selected full pint and links to its pub and nearby station", async () => {
  dataset.venues = groupVenuePrices([
    price({ price_gbp: 3.09, measure: undefined }),
    price({ app_price_id: "pub-half", pub_name: "The Half", address: "2 Test Street", measure: "half pint", price_gbp: 2 }),
    price({ app_price_id: "pub-five", pub_name: "The Five", address: "3 Test Street", price_gbp: 5 }),
    price({ app_price_id: "pub-six", pub_name: "The Six", address: "4 Test Street", price_gbp: 5.01 }),
  ]);
  const page = await BoroughPage({ params: Promise.resolve({ slug: "westminster" }) });
  const section = new JSDOM(renderToStaticMarkup(page)).window.document.querySelector(".boroughRound");
  expect(section?.textContent).toContain("£15.45");
  expect(section?.textContent).toContain("2 of 3 pubs");
  expect(section?.querySelector('a[href^="/pubs/"]')?.textContent).toBe("The Selected Arms");
  expect(section?.querySelector('a[href^="/stations/"]')).not.toBeNull();
  expect(section?.querySelector('a[href="/pub-crawl-cost"]')).not.toBeNull();
});
