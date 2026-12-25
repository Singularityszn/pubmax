import { readFileSync } from "node:fs";
import { join } from "node:path";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));

import AreaPage from "@/app/area/[slug]/page";
import { areaCandidateForVenue, buildAreaLanding, listAreaLandings } from "@/lib/areaLanding";
import { PRICED_LANDING_PUBLICATION_FLOORS } from "@/lib/pricedLanding";
import { groupVenuePrices, type Venue, type VenuePrice } from "@/lib/venues";

const venues = groupVenuePrices(
  JSON.parse(readFileSync(join(process.cwd(), "public/data/pint_prices_app_dataset.json"), "utf8")) as VenuePrice[],
);

describe("area root pages", () => {
  it("publish on the floor of 15 priced pubs alone, Soho and Shoreditch included", () => {
    expect(PRICED_LANDING_PUBLICATION_FLOORS.area).toBe(15);
    const published = listAreaLandings(venues);
    const slugs = published.map((landing) => landing.areaSlug);
    expect(slugs).toEqual(expect.arrayContaining(["piccadilly-soho", "shoreditch", "clapham", "victoria"]));
    for (const landing of published) expect(landing.totalPricedVenues).toBeGreaterThanOrEqual(15);
    expect(buildAreaLanding("barnes", venues)).toBeNull();
    expect(buildAreaLanding("not-an-area", venues)).toBeNull();
  });

  it("rank cheapest first, at most 20 rows, one pub once at its own cheapest pint", () => {
    const soho = buildAreaLanding("piccadilly-soho", venues)!;
    expect(soho.rows.length).toBeLessThanOrEqual(20);
    const prices = soho.rows.map((row) => row.priceGbp);
    expect([...prices].sort((a, b) => a - b)).toEqual(prices);
    expect(new Set(soho.rows.map((row) => row.venueId)).size).toBe(soho.rows.length);
  });

  it("take each figure, publisher and read from the row that owns it", () => {
    const venue = venues.find((candidate) => candidate.id === "venue-1ufn31x")!;
    const candidate = areaCandidateForVenue(venue)!;
    const owner = venue.prices.find((row) => row.price_gbp === candidate.priceGbp)!;
    expect(candidate.pintName).toBe(owner.pint_name);
    expect(candidate.priceGbp).toBe(Math.min(...venue.prices.map((row) => row.price_gbp as number)));
  });

  it("rank only the current beer pint when a pub also lists cheaper drinks", () => {
    const venue = venues.find((candidate) => candidate.id === "venue-1ufn31x")!;
    const pint = { ...venue.prices[0]!, pint_name: "Amstel", price_gbp: 6, scraped_at_values: "2026-09-10" };
    const alternatives = ["BOTTLED BEER", "Inch’s Cider", "Lucky Saint"].map((pint_name) => ({
      ...pint, pint_name, price_gbp: 4,
    }));
    expect(areaCandidateForVenue({ ...venue, prices: alternatives })).toBeNull();
    const earlier = { ...pint, price_gbp: 5, scraped_at_values: "2026-09-01" };
    expect(areaCandidateForVenue({ ...venue, prices: [...alternatives, earlier, pint] })).toMatchObject({
      pintName: "Amstel", priceGbp: 6, observedAt: "2026-09-10T00:00:00.000Z",
    });
  });

  it("leave out a venue that is not a public pub", () => {
    const bar: Venue = { ...venues[0]!, kind: "restaurant" };
    expect(areaCandidateForVenue(bar)).toBeNull();
  });

  it("render the answer, stations and map arrival without price attribution", async () => {
    const html = renderToStaticMarkup(await AreaPage({ params: Promise.resolve({ slug: "piccadilly-soho" }) }));
    expect(html).toContain("Cheapest pints in Piccadilly &amp; Soho");
    expect(html).toMatch(/The cheapest listed pint (in|around) Piccadilly &amp; Soho is <strong>£\d+\.\d{2}<\/strong>/);
    expect(html).not.toMatch(/Source read \d{1,2} \w+ \d{4}/);
    expect(html).toContain("Piccadilly Circus");
    expect(html).toContain('href="/map?area=piccadilly-soho"');
    expect(html).not.toContain("/map?q=");
  });
});
