import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/cheapestPintFreshness", () => ({ recentCheapestPintPrice: () => () => true }));
vi.mock("@/lib/priceRowEligibility.mjs", () => ({ isLivePintPriceRow: () => true, isLivePintBundleRow: () => true }));
vi.mock("@/lib/ukPriceBundle", () => ({ parseUkPriceBundleRows: () => [], authoritativeBundleRows: () => [] }));
vi.mock("node:fs/promises", () => ({
  readFile: async (file: string) => {
    if (file.endsWith("venues_slim.json")) return JSON.stringify({ rows: Array.from({ length: 20 }, (_, i) => ({ id: `venue-${i}`, name: `Pub ${i}`, borough: "Camden", lat: i, lng: i })) });
    if (file.endsWith("pint_prices_app_dataset.json")) return JSON.stringify(Array.from({ length: 21 }, (_, i) => ({ app_price_id: `price-${i}`, pub_name: `Pub ${i}`, pint_name: "Lager", price_gbp: 3 + i / 100, latitude: i, longitude: i, primary_borough: "Camden", pub_url: "https://example.com", scraped_at_values: "2026-12-01", has_individual_pub_page_row: true })));
    return "[]";
  },
}));

import { loadLandingPourLanes } from "@/lib/landingPourSnapshot.server";
import { countPourPubs } from "@/lib/landingPourData";

describe("landing pour snapshot", () => {
  it("counts all mapped venues, including those outside the sample, and excludes unmatched venues", async () => {
    const beer = (await loadLandingPourLanes())[0]!;
    expect(beer.rows.length).toBeLessThan(20);
    expect(beer.rows.every((row) => row.venueId)).toBe(true);
    expect(countPourPubs(beer.priceHistogram, 310)).toBe(11);
    expect(countPourPubs(beer.priceHistogram, 320)).toBe(20);
    expect(beer.boroughMinPence.Camden).toBe(300);
  });
});
