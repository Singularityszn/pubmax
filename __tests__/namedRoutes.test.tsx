import { readFileSync } from "node:fs";
import { join } from "node:path";

import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));

import NamedRoutePage, { generateMetadata } from "@/app/routes/[slug]/page";
import { curatedCrawlById } from "@/lib/curatedCrawls";
import {
  buildNamedRoute,
  NAMED_ROUTES,
  namedRoutePathForCrawl,
  straightLineMinutesLabel,
} from "@/lib/namedRoutes";
import { groupVenuePrices, type Venue, type VenuePrice } from "@/lib/venues";

const dataset = groupVenuePrices(
  JSON.parse(readFileSync(join(process.cwd(), "public/data/pint_prices_app_dataset.json"), "utf8")) as VenuePrice[],
);

function venue(id: string, longitude: number, latitude: number): Venue {
  return {
    ...dataset[0]!,
    id,
    name: id,
    longitude,
    latitude,
    prices: [],
    cheapestPrice: null,
  };
}

describe("named route pages", () => {
  it("give four curated crawls a page in their own namespace", () => {
    expect(NAMED_ROUTES.map((route) => route.slug)).toEqual([
      "victorian-soho",
      "camden-market",
      "borough-market",
      "fleet-street",
    ]);
    for (const route of NAMED_ROUTES) {
      expect(curatedCrawlById(route.crawlId)).toBeDefined();
      expect(namedRoutePathForCrawl(route.crawlId)).toBe(`/routes/${route.slug}`);
    }
    expect(namedRoutePathForCrawl("youngs-beer-gardens")).toBeNull();
  });

  it("resolve every stop in the committed dataset, in the crawl's order", () => {
    for (const { slug, crawlId } of NAMED_ROUTES) {
      const route = buildNamedRoute(slug, dataset);
      expect(route?.missingVenueIds, slug).toEqual([]);
      expect(route?.stops.map((stop) => stop.venueId), slug).toEqual(curatedCrawlById(crawlId)?.venueIds);
      expect(route?.totalKm, slug).toBeGreaterThan(0);
    }
  });

  it("label a walk figure as a straight-line estimate and never print 0 min", () => {
    expect(straightLineMinutesLabel(0)).toBe("about 1 min (straight-line estimate)");
    expect(straightLineMinutesLabel(0.36)).toBe("about 5 min (straight-line estimate)");
  });

  it("withhold the route total when a stop is missing, and never measure across the gap", () => {
    const ids = curatedCrawlById("victorian-soho")!.venueIds;
    const venues = [venue(ids[0]!, -0.1, 51.5), venue(ids[2]!, -0.1, 51.51), venue(ids[3]!, -0.1, 51.52)];
    const route = buildNamedRoute("victorian-soho", venues)!;
    expect(route.totalKm).toBeNull();
    expect(route.missingVenueIds).toEqual([ids[1], ids[4]]);
    const mapUrl = new URL(route.mapHref, "https://pubmaxxing.com");
    expect(mapUrl.searchParams.get("pubs")?.split(",")).toEqual(ids);
    expect(route.stops.map((stop) => [stop.position, stop.legKm === null])).toEqual([
      [1, true],
      [3, true],
      [4, false],
    ]);
  });

  it("uses one comparable pint row for the price, drink, publisher and day, and keeps an undated row's price", () => {
    const ids = curatedCrawlById("victorian-soho")!.venueIds;
    const first = venue(ids[0]!, -0.1, 51.5);
    const template = dataset[0]!.prices[0]!;
    const sourced = {
      ...first,
      cheapestPrice: 5,
      prices: [
        { ...template, price_gbp: 5, pint_name: "House lager", pub_url: "https://first.example/menu", scraped_at_values: "2026-07-03T23:10:47Z" },
        { ...template, price_gbp: 5, pint_name: "Other lager", pub_url: "https://second.example/menu", scraped_at_values: "2026-10-02T12:00:00Z" },
      ],
    };
    const result = buildNamedRoute("victorian-soho", [sourced])!;
    expect(result.stops[0]?.pint).toEqual({ priceGbp: 5, drinkName: "House lager", source: "first.example", readDay: "2026-07-04" });
    expect(buildNamedRoute("victorian-soho", [{ ...sourced, anchorLabel: "Half pint house lager" }])!.stops[0]?.pint).toBeNull();
    expect(buildNamedRoute("victorian-soho", [{ ...sourced, prices: [{ ...sourced.prices[0]!, pint_name: "Half pint lager" }] }])!.stops[0]?.pint).toBeNull();
    expect(buildNamedRoute("victorian-soho", [{ ...sourced, prices: [{ ...sourced.prices[0]!, pub_url: "" }] }])!.stops[0]?.pint).toBeNull();
    const undated = { priceGbp: 5, drinkName: "House lager", source: "first.example", readDay: null };
    expect(buildNamedRoute("victorian-soho", [{ ...sourced, prices: [{ ...sourced.prices[0]!, scraped_at_values: "" }] }])!.stops[0]?.pint).toEqual(undated);
    expect(buildNamedRoute("victorian-soho", [{ ...sourced, prices: [{ ...sourced.prices[0]!, scraped_at_values: "2999-01-01T12:00:00Z" }] }])!.stops[0]?.pint).toEqual(undated);
  });

  it.each([
    { pint_name: "Lager", measure: "bottle" },
    { pint_name: "Lager 330ml bottle" },
    { pint_name: "Lager 330ml bottle", measure: "pint" },
    { pint_name: "Lager", measure: "half" },
  ])("takes a tied pint whole and refuses a lone non-pint row: $pint_name / $measure", (serving) => {
    const id = curatedCrawlById("victorian-soho")!.venueIds[0]!;
    const first = venue(id, -0.1, 51.5);
    const template = dataset[0]!.prices[0]!;
    const short = { ...template, measure: undefined, ...serving, price_gbp: 5, pub_url: "https://bottle.example/menu", scraped_at_values: "2026-10-02" };
    const tied = buildNamedRoute("victorian-soho", [{
      ...first,
      cheapestPrice: 5,
      prices: [short, { ...template, pint_name: "House lager", measure: "pint", price_gbp: 5, pub_url: "https://pint.example/menu", scraped_at_values: "2026-10-03" }],
    }])!;
    expect(tied.stops[0]?.pint).toEqual({ priceGbp: 5, drinkName: "House lager", source: "pint.example", readDay: "2026-10-03" });
    const alone = buildNamedRoute("victorian-soho", [{ ...first, cheapestPrice: 5, prices: [short] }])!;
    expect(alone.stops).toHaveLength(1);
    expect(alone.stops[0]).toMatchObject({ venueId: id, position: 1, pint: null });
    expect(alone.missingVenueIds).not.toContain(id);
  });

  it("keeps an explicit pint with its own publisher and full read day", () => {
    const id = curatedCrawlById("victorian-soho")!.venueIds[0]!;
    const template = dataset[0]!.prices[0]!;
    const route = buildNamedRoute("victorian-soho", [{
      ...venue(id, -0.1, 51.5),
      cheapestPrice: 5,
      prices: [
        { ...template, pint_name: "House lager", measure: "pint", price_gbp: 5, pub_url: "https://pint.example/menu", scraped_at_values: "2026-10-02" },
        { ...template, pint_name: "Other lager", measure: "bottle", price_gbp: 5, pub_url: "https://bottle.example/menu", scraped_at_values: "2026-10-03" },
      ],
    }])!;
    expect(route.stops[0]?.pint).toEqual({ priceGbp: 5, drinkName: "House lager", source: "pint.example", readDay: "2026-10-02" });
  });

  it("carry one canonical, the free and self-guided title, and no index for an unknown slug", async () => {
    const metadata = await generateMetadata({ params: Promise.resolve({ slug: "victorian-soho" }) });
    expect(metadata.title).toBe("Victorian Soho: a free, self-guided London pub crawl");
    expect(metadata.alternates?.canonical).toBe("/routes/victorian-soho");
    expect(metadata.openGraph).toMatchObject({ url: "/routes/victorian-soho" });
    expect(String(metadata.description)).not.toMatch(/[–—]/);
    const unknown = await generateMetadata({ params: Promise.resolve({ slug: "soho" }) });
    expect(unknown.robots).toEqual({ index: false, follow: false });
  });

  it("print each stop's price with its source and read day, and the straight-line label", async () => {
    const html = renderToStaticMarkup(await NamedRoutePage({ params: Promise.resolve({ slug: "victorian-soho" }) }));
    expect(html).toContain("<h1");
    expect(html).toContain("Victorian Soho");
    expect(html).not.toMatch(/Source read \d{1,2} [A-Z][a-z]+ \d{4}|Source read date unknown/);
    expect(html).toContain("(straight-line estimate)");
    expect(html).not.toMatch(/\d+ min walk/);
    expect(html).toContain('href="/pubs/venue-1ufn31x#ledger"');
    expect(html).toContain("/map?mode=build&amp;pubs=");
  });
});
