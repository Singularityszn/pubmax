import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import FeedSightings from "@/components/feed/FeedSightings";
import type { SightingDTO } from "@/lib/feedSightings";

const sighting: SightingDTO = {
  id: "sighting-venue-test",
  venueId: "venue-test",
  venueName: "The Crown and Horseshoes",
  venueMapUrl: "/map?sel=venue-test",
  drink: "Hawk Ridge White IPA with a deliberately long name",
  priceGbp: 5.25,
  priceLabel: "£5.25",
  sourceLabel: "Greene King official site",
  sourceUrl: "https://www.greeneking.co.uk/pubs/example",
  sourceDomain: "greeneking.co.uk",
  observedAt: "2026-07-20T12:00:00.000Z",
};

describe("FeedSightings", () => {
  it("groups prices under one heading without attribution", () => {
    const html = renderToStaticMarkup(
      createElement(FeedSightings, { variant: "primary", sightings: [sighting] }),
    );

    expect(html).toContain("Pint prices");
    expect(html).not.toMatch(/spotted/i);
    expect(html).toContain("Hawk Ridge White IPA with a deliberately long name");
    expect(html).not.toContain("greeneking.co.uk");

    const drink = html.indexOf('class="feedSightingDrink"');
    const price = html.indexOf("feedSightingPrice");
    const venue = html.indexOf('class="feedSightingVenue"');
    const source = html.indexOf('class="feedSightingSource"');
    expect(drink).toBeGreaterThan(-1);
    expect(drink).toBeLessThan(price);
    expect(price).toBeLessThan(venue);
    expect(source).toBe(-1);
  });

  it("names the drink, price and pub in each accessible name", () => {
    const html = renderToStaticMarkup(
      createElement(FeedSightings, { variant: "strip", sightings: [sighting] }),
    );

    expect(html).toMatch(
      /aria-label="Hawk Ridge White IPA with a deliberately long name at £5.25, The Crown and Horseshoes\. Open on the map\."/,
    );
  });

  it("omits publishers and observation dates from each row", () => {
    const html = renderToStaticMarkup(
      createElement(FeedSightings, { variant: "primary", sightings: [sighting] }),
    );

    expect(html).not.toContain("greeneking.co.uk · 20 Jul");
    expect(html).not.toMatch(/\d+[dwhm] ago/);
  });

  it("tells a cold-start reader why the rows are sourced rather than logged", () => {
    const primary = renderToStaticMarkup(
      createElement(FeedSightings, { variant: "primary", sightings: [sighting] }),
    );
    const strip = renderToStaticMarkup(
      createElement(FeedSightings, { variant: "strip", sightings: [sighting] }),
    );

    expect(primary).toContain("No pints logged here yet tonight");
    expect(primary).toContain('class="feedSightingsLede"');
    // The strip sits below real drops, which already answer the question.
    expect(strip).not.toContain('class="feedSightingsLede"');
  });

  it("names the section with one id in both variants", () => {
    for (const variant of ["primary", "strip"] as const) {
      const html = renderToStaticMarkup(
        createElement(FeedSightings, { variant, sightings: [sighting] }),
      );
      expect(html).toContain('aria-labelledby="feed-sightings-title"');
      expect(html).toContain('id="feed-sightings-title"');
      expect(html).not.toContain("feed-sightings-strip-title");
    }
  });

  it("keeps one contribution action after primary sourced rows", () => {
    const primary = renderToStaticMarkup(
      createElement(FeedSightings, { variant: "primary", sightings: [sighting] }),
    );
    const strip = renderToStaticMarkup(
      createElement(FeedSightings, { variant: "strip", sightings: [sighting] }),
    );

    expect(primary).toContain('href="/map?log=1"');
    expect(primary).toContain("Find a pub and drop a pint");
    expect(strip).not.toContain('href="/map?log=1"');
  });
});
