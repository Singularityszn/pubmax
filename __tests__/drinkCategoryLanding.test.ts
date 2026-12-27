import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { drinkCategoryAnswer, drinkCategoryFaq } from "@/components/drinks/DrinkCategoryLandingContent";
import { loadDrinkCategoryBoroughLandings, loadDrinkCategoryLandings } from "@/lib/drinkCategoryLanding.server";

import { DRINK_CATEGORY_PAGES, buildDrinkCategoryBoroughLandings, buildDrinkCategoryLanding, drinkCategoryRoute, findDrinkCategoryPage } from "@/lib/drinkCategoryLanding";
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
      ["venue-00", 5, "House white, 175ml"],
      ["venue-01", 5.1, "House white, 175ml"],
    ]);
    expect(landing).toMatchObject({ totalPricedVenues: 26, tiedLowest: 1 });
    expect(landing.rows).toHaveLength(20);
  });

  it("publishes the wine page from the shipped index, and every claim names a glass size", async () => {
    const [landing] = await loadDrinkCategoryLandings(Date.parse("2026-12-27T12:00:00Z"));
    expect(landing?.page.slug).toBe("wine");
    expect(landing!.rows.every((row) => /\b(?:125|175|250)\s*ml\b/i.test(row.pintName))).toBe(true);
    expect(drinkCategoryAnswer(landing!).text).toMatch(/^The cheapest listed glass of wine in London is £\d+\.\d\d at .+ml.*\.$/);
    expect(drinkCategoryFaq(landing!).map((entry) => entry.question)).toEqual([
      "Where is the cheapest glass of wine in London?",
      "How many London pubs list a price for a glass of wine?",
      "How much is a glass of wine in a London pub?",
    ]);
  });

  it("gives a borough its own page only over the borough floor, and only beside a London page", () => {
    const floor = PRICED_LANDING_PUBLICATION_FLOORS["drink-category-place"];
    const inBorough = (id: string) => ({ venueName: `Pub ${id}`, borough: Number(id.slice(-2)) < floor ? "Camden" : Number(id.slice(-2)) < 2 * floor - 1 ? "Brent" : "Westminster" });
    const boroughs = buildDrinkCategoryBoroughLandings(wine, offers(30), inBorough);
    expect(boroughs.map((landing) => [drinkCategoryRoute(landing), landing.totalPricedVenues])).toEqual([
      ["/borough/camden/drink/wine", floor],
      ["/borough/westminster/drink/wine", 30 - (2 * floor - 1)],
    ]);
    expect(drinkCategoryAnswer(boroughs[0]!).text).toMatch(/^The cheapest listed glass of wine in Camden is £5\.00 at Pub venue-00 \(/);
    expect(buildDrinkCategoryBoroughLandings(wine, offers(19), inBorough)).toEqual([]);
  });

  it("publishes borough pages from the shipped index, each a part of the London page", async () => {
    const now = Date.parse("2026-12-27T12:00:00Z");
    const [[london], boroughs] = await Promise.all([loadDrinkCategoryLandings(now), loadDrinkCategoryBoroughLandings(now)]);
    expect(boroughs.length).toBeGreaterThan(0);
    expect(boroughs.reduce((sum, landing) => sum + landing.totalPricedVenues, 0)).toBeLessThanOrEqual(london!.totalPricedVenues);
    expect(boroughs.every((landing) => landing.rows.every((row) => row.borough === landing.place!.name))).toBe(true);
  });

  it("keeps a drink page's address clear of every beer page", () => {
    const beers = new Set(DRINK_BRAND_LANDING_CATALOG.map((brand) => brand.id));
    expect(DRINK_CATEGORY_PAGES.filter((page) => beers.has(page.slug))).toEqual([]);
  });
});
