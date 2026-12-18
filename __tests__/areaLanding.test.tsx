import { readFileSync } from "node:fs";
import { join } from "node:path";
import { JSDOM } from "jsdom";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));

import AreaPage, { generateMetadata } from "@/app/area/[slug]/page";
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

  it("print a collection date on every area that publishes today", () => {
    for (const landing of listAreaLandings(venues)) {
      expect({ area: landing.areaSlug, collectedAt: landing.collectedAt }).toEqual({
        area: landing.areaSlug,
        collectedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}/),
      });
    }
  });

  it("break a price tie on the beer pages' order, whatever order the dataset holds", () => {
    const venue = venues.find((candidate) => {
      const prices = candidate.prices.map((row) => row.price_gbp).filter((price) => typeof price === "number");
      const lowest = Math.min(...prices);
      return candidate.prices.filter((row) => row.price_gbp === lowest).length > 1 && areaCandidateForVenue(candidate);
    })!;
    expect(venue).toBeDefined();
    const forward = areaCandidateForVenue(venue)!;
    const reversed = areaCandidateForVenue({ ...venue, prices: [...venue.prices].reverse() })!;
    expect(reversed.pintName).toBe(forward.pintName);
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

  it("carry one canonical and noindex an area without a page", async () => {
    const metadata = await generateMetadata({ params: Promise.resolve({ slug: "shoreditch" }) });
    expect(metadata.title).toMatch(/^Cheapest pints in Shoreditch - prices checked [A-Z][a-z]{2} \d{4}$/);
    expect(metadata.description).toMatch(/^The cheapest listed pint (in|around) Shoreditch is £\d+\.\d{2} at /);
    expect(metadata.description).not.toMatch(/Source read \d{1,2} \w+ \d{4}/);
    expect(metadata.alternates?.canonical).toBe("/area/shoreditch");
    const held = await generateMetadata({ params: Promise.resolve({ slug: "barnes" }) });
    expect(held.robots).toEqual({ index: false, follow: false });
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

  it("keeps Hercules Pillars in Camden and explains its nearby Soho listing", async () => {
    const html = renderToStaticMarkup(await AreaPage({ params: Promise.resolve({ slug: "piccadilly-soho" }) }));
    const document = new JSDOM(html).window.document;
    const day = document.querySelector(".drinkBrandDirectory__from time")?.textContent;
    expect(day).toBeTruthy();
    const answer = `The cheapest listed pint around Piccadilly & Soho is £4.20 at Hercules Pillars, near Piccadilly & Soho (Cask Ale, checked ${day}).`;
    expect(document.querySelector(".drinkBrandDirectory__from")?.textContent).toBe(answer);
    const metadata = await generateMetadata({ params: Promise.resolve({ slug: "piccadilly-soho" }) });
    expect(metadata.description).toContain(answer);
    const rows = [...document.querySelectorAll(".drinkBrandDirectory__row")];
    const hercules = rows.find((row) => row.querySelector("a")?.textContent === "Hercules Pillars");
    const location = hercules?.querySelector(".drinkBrandDirectory__borough");
    expect(location?.querySelector("span")?.textContent).toMatch(/Great Queen St/i);
    location?.querySelector("span")?.remove();
    expect(location?.textContent?.trim()).toBe(
      "Camden, near Piccadilly & Soho",
    );
    expect(buildAreaLanding("piccadilly-soho", venues)?.rows.find((row) => row.venueName === "Hercules Pillars")?.borough).toBe("Camden");
    expect(rows.some((row) => row.querySelector(".drinkBrandDirectory__borough")?.textContent?.trim().endsWith("Westminster"))).toBe(true);
  });

  // Design review, 6 Nov 2026: the head printed "Source read 2 October 2026"
  // and the next line "Oldest source read shown here: 2 October 2026.". The
  // oldest read is said only when it is another day than the head's.
  it("never prints the same source day twice in its head", async () => {
    for (const landing of listAreaLandings(venues)) {
      const html = renderToStaticMarkup(await AreaPage({ params: Promise.resolve({ slug: landing.areaSlug }) }));
      const head = html.match(/Source read (\d{1,2} \w+ \d{4})/)?.[1];
      const oldest = html.match(/Oldest source read shown here: (\d{1,2} \w+ \d{4})/)?.[1];
      if (head && oldest) expect(oldest, landing.areaSlug).not.toBe(head);
    }
  });
});
