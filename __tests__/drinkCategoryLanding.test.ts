import { describe, expect, it } from "vitest";

import { DRINK_CATEGORY_PAGES, buildDrinkCategoryLanding, findDrinkCategoryPage } from "@/lib/drinkCategoryLanding";
import { DRINK_BRAND_LANDING_CATALOG } from "@/lib/drinkBrandLanding";
import { PRICED_LANDING_PUBLICATION_FLOORS } from "@/lib/pricedLanding";

const wine = findDrinkCategoryPage("wine")!;
const offer = (pricePence: number, servingSize: string | null = "175ml") =>
  ({ pricePence, drink: "House white", servingSize, sourceUrl: "https://pub.example/menu", observedAt: "2026-12-15" });
const pub = (venueId: string) => ({ venueName: `Pub ${venueId}`, borough: "Camden" });
const offers = (count: number, from = 500) =>
  Object.fromEntries(Array.from({ length: count }, (_, index) => [`venue-${String(index).padStart(2, "0")}`, offer(from + index * 10)]));

describe("buildDrinkCategoryLanding", () => {
  it("publishes no page below the floor, and counts only pubs the page may name", () => {
    const floor = PRICED_LANDING_PUBLICATION_FLOORS["drink-category"];
    expect(buildDrinkCategoryLanding(wine, offers(floor - 1), pub)).toBeNull();
    expect(buildDrinkCategoryLanding(wine, offers(floor), pub)?.totalPricedVenues).toBe(floor);
    expect(buildDrinkCategoryLanding(wine, offers(floor), (id) => id === "venue-00" ? null : pub(id))).toBeNull();
  });

  it("ranks cheapest first and prints each row's own serving", () => {
    const landing = buildDrinkCategoryLanding(
      wine,
      { ...offers(25), "venue-small": offer(325, "125ml"), "venue-unknown": offer(400, "Not stated"), "venue-free": offer(0) },
      pub,
    )!;
    expect(landing.rows.slice(0, 3).map((row) => [row.venueId, row.priceGbp, row.pintName])).toEqual([
      ["venue-small", 3.25, "House white, 125ml"],
      ["venue-unknown", 4, "House white"],
      ["venue-00", 5, "House white, 175ml"],
    ]);
    expect(landing).toMatchObject({ totalPricedVenues: 27, tiedLowest: 1 });
    expect(landing.rows).toHaveLength(20);
  });

  it("keeps a drink page's address clear of every beer page", () => {
    const beers = new Set(DRINK_BRAND_LANDING_CATALOG.map((brand) => brand.id));
    expect(DRINK_CATEGORY_PAGES.filter((page) => beers.has(page.slug))).toEqual([]);
  });
});
