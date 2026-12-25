// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import CrawlReceipt from "@/components/wild/CrawlReceipt";
import { buildNamedRoute } from "@/lib/namedRoutes";
import { groupVenuePrices, type VenuePrice } from "@/lib/venues";
import {
  type WildCrawl,
  type WildCrawlStop,
} from "@/lib/wildPintLineCrawl";
import { straightLineMinutes, wildCrawlFromNamedRoute } from "@/lib/wildPintLineRoute";

function stop(position: number, priceGbp: number | null, extra: Partial<WildCrawlStop["pint"]> = {}): WildCrawlStop {
  return {
    position,
    name: `Pub ${position}`,
    point: [-0.13 + position * 0.001, 51.51],
    pint:
      priceGbp === null
        ? null
        : {
            priceGbp,
            drink: "Amstel",
            band: "average",
            source: "Pint Prices",
            readDay: "2026-10-02",
            readDayLabel: "2 October 2026",
            ...extra,
          },
    legMinutes: position === 1 ? null : 2,
  };
}

describe("a named route as a wild crawl", () => {
  const venues = groupVenuePrices(
    JSON.parse(readFileSync(join(process.cwd(), "public/data/pint_prices_app_dataset.json"), "utf8")) as VenuePrice[],
  );

  it("carries the page's own stops, prices, bands, read days and straight-line walks", () => {
    const route = buildNamedRoute("victorian-soho", venues)!;
    const crawl = wildCrawlFromNamedRoute(route, venues, (name) => name.toLowerCase(), Date.parse("2026-11-02T12:00:00Z"));
    expect(crawl.name).toBe(route.crawl.name);
    expect(crawl.stops.map((s) => s.name)).toEqual(route.stops.map((s) => s.name));
    expect(crawl.stops.map((s) => s.pint?.priceGbp ?? null)).toEqual(route.stops.map((s) => s.pint?.priceGbp ?? null));
    expect(crawl.stops[0]!.legMinutes).toBeNull();
    for (const [i, s] of crawl.stops.entries()) {
      expect(s.point).not.toBeNull();
      if (i > 0) expect(s.legMinutes).toBe(straightLineMinutes(route.stops[i]!.legKm!));
      if (s.pint) {
        expect(["cheap", "average", "expensive"]).toContain(s.pint.band);
        expect(s.pint.drink).toBe(s.pint.drink.toLowerCase());
      }
    }
    expect(crawl.totalMinutes).toBe(straightLineMinutes(route.totalKm!));
  });
});

const CRAWL: WildCrawl = {
  name: "Victorian Soho",
  plannedStops: 4,
  stops: [stop(1, 6.1), stop(2, null), stop(3, 6.75, { band: "expensive" }), stop(4, 5.7, { band: "cheap" })],
  totalKm: 0.45,
  totalMinutes: 6,
};

describe("the receipt as it renders", () => {
  const html = renderToStaticMarkup(createElement(CrawlReceipt, { crawl: CRAWL }));

  it("adds the priced stops only, rounds for three and splits it", () => {
    expect(html).toContain("£18.55");
    expect(html).toContain("£55.65");
    expect(html).toMatch(/Split <span class="crawlReceipt__peopleCount">3<\/span> ways/);
    expect(html).toContain("£18.55 each");
    expect(html).toContain("Selected pints subtotal");
    expect(html).not.toContain("What the night costs");
  });
});

// The same crawl after the dataset lost its fifth planned stop: four pubs, all
// priced, and one publisher left unrecorded.
const LOST_ONE: WildCrawl = {
  name: "Victorian Soho",
  plannedStops: 5,
  stops: [stop(1, 6.1), stop(2, 6.75), stop(3, 6.05, { source: null }), stop(4, 5.7)],
  totalKm: null,
  totalMinutes: null,
};

describe("the receipt over a crawl that has lost a stop", () => {
  const html = renderToStaticMarkup(createElement(CrawlReceipt, { crawl: LOST_ONE }));
  const text = html.replace(/<[^>]+>/g, "");

  it("never says every stop, and says the missing one plainly", () => {
    expect(text).not.toMatch(/at every stop/);
    expect(text).toContain("A pint at each priced stop");
    expect(text).toContain("A round at each priced stop for 3");
    expect(text).toContain("one each at every priced stop.");
    expect(text).toContain("1 planned stop is missing from our pub list, so it is not shown or counted.");
    // Every listed stop has a price, so no listed stop is said to lack one.
    expect(text).not.toContain("no listed price, so the total");
  });
});
