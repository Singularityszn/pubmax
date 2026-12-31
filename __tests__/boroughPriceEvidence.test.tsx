import { JSDOM } from "jsdom";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { groupVenuePrices, type Venue, type VenuePrice } from "@/lib/venues";
import * as venueDetails from "@/lib/venueDetailIndex";

const dataset = vi.hoisted(() => ({ venues: [] as Venue[] }));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ "x-nonce": "test-nonce" }) }));
vi.mock("@/lib/pintPriceLandingDataset.server", () => ({
  loadPintPriceLandingVenues: async () => dataset.venues,
}));
vi.mock("@/lib/listedBeerPrices.server", () => ({
  loadBeerPricedVenues: async () => dataset.venues.map((venue) => ({
    ...venue,
    beerPints: [{
      name: "Peroni", priceGbp: 5.25, observedAt: "2026-02-18T12:00:00Z",
      publisher: { label: "Pub menu", url: "https://first.example/menu" },
    }],
  })),
}));
vi.mock("@/lib/historic", () => ({ loadHistoricPubs: async () => [] }));
vi.mock("@/lib/areaNews.server", () => ({ loadAreaNews: async () => ({ status: "ready", entries: [] }) }));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));
vi.mock("@/components/borough/BoroughPassportSlice", () => ({ default: () => null }));

import BoroughIndexPage from "@/app/borough/page";
import BoroughPage, { generateMetadata } from "@/app/borough/[slug]/page";
import { boroughPubRowData } from "@/app/borough/[slug]/boroughPubRows.server";
import { resetBoroughIndexForTests } from "@/lib/boroughIndex.server";
import { listBoroughs, pubsInBorough } from "@/lib/boroughs";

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
  it("links every venue by name in server HTML without changing the 24 ranked rows", async () => {
    dataset.venues = Array.from({ length: 26 }, (_, i) => ({
      ...dataset.venues[0]!, id: `pub-${i}`, address: `${i} High Street, London SW1A 1AA`,
      name: i === 25 ? "The Albert" : `Venue ${i}`,
    }));
    const detail = vi.spyOn(venueDetails, "venueDetailAddress").mockImplementation(async (id) =>
      id === "pub-25" ? "1 Albert Street, London SW1V 1AA" : undefined);
    const page = await BoroughPage({ params: Promise.resolve({ slug: "westminster" }) }).finally(() => detail.mockRestore());
    const document = new JSDOM(renderToStaticMarkup(page)).window.document;
    const directory = document.querySelector(".boroughPubs details");
    const links = Array.from(directory?.querySelectorAll("a") ?? []);
    expect(document.querySelectorAll(".boroughPubRows > li")).toHaveLength(24);
    expect(links.map(a => a.getAttribute("href")).sort()).toEqual(dataset.venues.map(v => `/pubs/${v.id}`).sort());
    expect(links.at(0)?.textContent).toContain("The Albert");
    expect(links.at(0)?.textContent).toContain("SW1V 1AA");
    const schemas = document.querySelectorAll('script[type="application/ld+json"]');
    expect(Array.from(schemas, (script) => script.textContent)).toContainEqual(
      expect.stringContaining("1 Albert Street, London SW1V 1AA"),
    );
    expect(directory?.textContent).not.toContain("£");
  });

  it("quotes the drink guide's menu price instead of the general pint price", async () => {
    dataset.venues = Array.from({ length: 21 }, (_, i) => ({
      ...dataset.venues[0]!, id: `pub-${i}`, name: `Venue ${i}`,
    }));
    const page = await BoroughPage({ params: Promise.resolve({ slug: "westminster" }) });
    const document = new JSDOM(renderToStaticMarkup(page)).window.document;
    const row = document.querySelector('a[href="/borough/westminster/drink/peroni"]')?.closest("li");
    expect(row?.querySelector(".rowListTrailing")?.textContent).toBe("£5.25");
    expect(row?.querySelector(".rowListMeta")?.textContent).toBe("Venue 0");
    expect(row?.textContent).toContain("Median £5.25 across 21 pubs");
    expect(row?.querySelector("time")).toBeNull();
  });

  it("serializes only the borough row display contract, including selected evidence", () => {
    const pub = dataset.venues[0]!;
    const projected = JSON.parse(JSON.stringify(boroughPubRowData(pub)));
    expect(projected).toEqual({
      id: pub.id,
      name: "The Selected Arms",
      pintLabel: null,
      price: { label: "£3.50", variant: "baseline", band: "cheap" },
      evidence: {
        drinkLabel: "Selected lager",
        servingSize: "Pint",
        publisher: { label: "first.example", url: "https://first.example/menu" },
        sourceKind: "listed",
        observedOn: "2026-01-12",
      },
    });
  });

  it.each([
    [3.5, "£3.50", "cheap"],
    [6, "£6.00", "average"],
    [7, "£7.00", "expensive"],
  ])("renders the London pint band for £%s", async (priceGbp, label, band) => {
    dataset.venues = groupVenuePrices([price({ price_gbp: priceGbp })]);
    const document = new JSDOM(renderToStaticMarkup(await BoroughPage({ params: Promise.resolve({ slug: "westminster" }) }))).window.document;
    const badge = document.querySelector(".boroughPubRows .priceBadge")!;
    expect(badge.textContent).toBe(label);
    expect(badge.classList.contains(`priceBand-${band}`)).toBe(true);
    expect(badge.classList.contains("price-plaque")).toBe(true);
  });

  it.each([
    ["half pint", null],
    ["pint", "cheap"],
  ])("bands a listed %s read long ago only when it is a pint", (servingSize, band) => {
    const pub = { ...dataset.venues[0]!, cheapestPrice: null, prices: [],
      bundlePrices: { listed: { priceGbp: 3, sourceUrl: "https://example.com/menu", observedAt: "2025-01-12", publisher: null, drinkLabel: "Selected lager", servingSize } } };
    expect(boroughPubRowData(pub).price).toEqual({ label: "£3.00", variant: "current", band });
  });

  it("shares the indexed pint even when older price rows do not name its publisher", () => {
    const pub = { ...dataset.venues[0]!, bundlePint: true as const, prices: [],
      cheapestPint: "Listed bitter", measure: "pint", priceSource: "Pintchecker", priceObservedAt: "2026-01-12" };
    expect(boroughPubRowData(pub, 0).share).toMatchObject({ drinkLabel: "Listed bitter", priceGbp: 3.5 });
    expect(boroughPubRowData({ ...pub, priceSource: undefined }, 0).share).toBeFalsy();
    expect(boroughPubRowData({ ...pub, priceObservedAt: undefined }, 0).share).toBeFalsy();
  });

  it("renders a cocktail anchor without a pint band", async () => {
    dataset.venues = [{ ...dataset.venues[0]!, kind: "bar", anchorLabel: "Cocktail", cheapestPrice: 12, cheapestPint: "Cocktail" }];
    const document = new JSDOM(renderToStaticMarkup(await BoroughPage({ params: Promise.resolve({ slug: "westminster" }) }))).window.document;
    const badge = document.querySelector(".boroughPubRows .priceBadge")!;
    expect(badge.textContent).toBe("£12.00");
    expect(Array.from(badge.classList).filter((name) => name.startsWith("priceBand-"))).toEqual([]);
  });

  it("keeps each chapter price and its existing map and history doors", async () => {
    const document = new JSDOM(renderToStaticMarkup(await BoroughPage({ params: Promise.resolve({ slug: "westminster" }) }))).window.document;
    expect(document.querySelector(".boroughScreen time")?.textContent).toBe("12 January 2026");
    const row = document.querySelector(".boroughPubRows > li")!;
    expect(row.textContent).toContain("£3.50");
    expect(row.textContent).toContain("Selected lager · Pint");
    expect(row.querySelector("button")?.getAttribute("aria-label")).toBe("Send to friends: The Selected Arms");
    expect(row.querySelector('a[target="_blank"]')).toBeNull();
    expect(row.querySelector("time")).toBeNull();
    expect(row.textContent).not.toContain("Equal-price cider");
    const id = dataset.venues[0]!.id;
    expect(row.querySelector(".rowListTitleLink")?.getAttribute("href")).toContain(`sel=${id}`);
    expect(row.querySelector(".boroughLedgerLink")?.getAttribute("href")).toBe(`/pubs/${id}#ledger`);
  });

  it("omits an unstated serving instead of inventing a pint measure", async () => {
    dataset.venues = groupVenuePrices([price({ measure: undefined })]);
    const document = new JSDOM(renderToStaticMarkup(await BoroughIndexPage())).window.document;
    const row = document.querySelector(".boroughRow")!;
    expect(row.textContent).toContain("£3.50");
    expect(row.textContent).toContain("Selected lager");
    expect(row.querySelector("time")).toBeNull();
  });

  it("omits attribution for a timestamp without a timezone", async () => {
    dataset.venues = groupVenuePrices([price({ scraped_at_values: "2026-10-02T00:30:00" })]);
    const document = new JSDOM(renderToStaticMarkup(await BoroughPage({ params: Promise.resolve({ slug: "westminster" }) }))).window.document;
    const row = document.querySelector(".boroughPubRows > li")!;
    expect(row.textContent).toContain("£3.50");
    expect(row.textContent).not.toContain("Listed by first.example");
    expect(row.textContent).not.toContain("Read date unavailable");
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
    expect(rows.map(row => Boolean(row.querySelector(".sharePintButton")))).toEqual([true, false, false]);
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

  it("breaks index and chapter ties on the same name, and excludes non-public bars", () => {
    dataset.venues = groupVenuePrices([
      price(),
      price({ pub_name: "Alpha Arms", address: "2 Test Street" }),
      price({ pub_name: "Alpha Arms", address: "4 Test Street" }),
      price({ pub_name: "UCL Students' Union", address: "3 Test Street", price_gbp: 2.5 }),
    ]);
    const summary = listBoroughs(dataset.venues)[0]!;
    const listed = pubsInBorough(dataset.venues, "westminster");
    expect(summary.cheapestGbp).toBe(3.5);
    expect(summary.cheapestPint?.venueId).toBe(listed[0]!.id);
    expect(listBoroughs([...dataset.venues].reverse())[0]!.cheapestPint?.venueId).toBe(listed[0]!.id);
    expect(listed.map((pub) => pub.name)).toEqual(["Alpha Arms", "Alpha Arms", "The Selected Arms", "UCL Students' Union"]);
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
  const document = new JSDOM(renderToStaticMarkup(page)).window.document;
  const section = document.querySelector(".boroughRound");
  const total = "Five pints would cost £15.45";
  expect(document.querySelector('a[href="#boroughRoundTitle"]')?.textContent).toContain(total);
  const metadata = await generateMetadata({ params: Promise.resolve({ slug: "westminster" }) });
  expect(metadata.description).toContain(total);
  expect(section?.textContent).toContain("£15.45");
  expect(section?.textContent).toContain("2 of 3 pubs");
  expect(section?.querySelector('a[href^="/pubs/"]')?.textContent).toBe("The Selected Arms");
  expect(section?.querySelector('a[href^="/stations/"]')).not.toBeNull();
  expect(section?.querySelector('a[href="/pub-crawl-cost"]')).not.toBeNull();
});
