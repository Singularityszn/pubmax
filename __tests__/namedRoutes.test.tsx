import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/nav/SiteNav", () => ({ default: () => null }));

import { curatedCrawlById } from "@/lib/curatedCrawls";
import {
  buildNamedRoute,
  NAMED_ROUTES,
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
  it("keeps the map listing together and never substitutes a legacy price for a missing pin", () => {
    const slug = "wapping-riverside";
    const id = curatedCrawlById("riverside-heritage")!.venueIds[0]!;
    const record = dataset.find((pub) => pub.id === id)!;
    const pin = {
      cheapestPrice: 7.5, cheapestPint: "Pale Ale", measure: "pint",
      priceSource: "Pub menu", priceObservedAt: "2026-12-07",
    };
    const route = buildNamedRoute(slug, [record], new Map([[id, { slimVenue: pin }]]))!;
    expect(route.stops[0]?.pint).toEqual({
      priceGbp: 7.5, drinkName: "Pale Ale", source: "Pub menu", readDay: "2026-12-07",
    });
    expect(buildNamedRoute(slug, [record], new Map())!.stops[0]?.pint).toBeNull();
  });

  it("resolve every stop in the committed dataset, in the crawl's order", () => {
    for (const { slug, crawlId } of NAMED_ROUTES) {
      const route = buildNamedRoute(slug, dataset);
      expect(route?.missingVenueIds, slug).toEqual([]);
      expect(route?.stops.map((stop) => stop.venueId), slug).toEqual(curatedCrawlById(crawlId)?.venueIds);
      expect(route?.totalKm, slug).toBeGreaterThan(0);
    }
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
});
