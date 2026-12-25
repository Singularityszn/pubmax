import { describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
import { getNightArea, isNightAreaRouteReady } from "@/lib/nightAreas";
import { listDrinkBrandAreaLandings } from "@/lib/drinkBrandAreaLanding";
import { listDrinkBrandLandings } from "@/lib/drinkBrandLanding";
import { listAreaLandings } from "@/lib/areaLanding";
import { loadPintPriceLandingVenues } from "@/lib/pintPriceLandingDataset.server";

describe("unverified Night Area reviews", () => {
  it("publishes priced area-brand pages without certifying a route review", async () => {
    const venues = await loadPintPriceLandingVenues();
    const landings = listDrinkBrandAreaLandings(venues);
    expect(landings).toEqual(expect.arrayContaining([
      expect.objectContaining({ areaSlug: "victoria", brandSlug: "guinness" }),
    ]));
    for (const landing of landings) {
      expect(landing.totalPricedVenues).toBeGreaterThanOrEqual(10);
      expect(landing.areaEstimate?.basis).toBe("area_median");
      expect(isNightAreaRouteReady(getNightArea(landing.areaSlug))).toBe(false);
    }
    expect(listDrinkBrandLandings(venues).length).toBeGreaterThan(0);
    expect(listAreaLandings(venues).length).toBeGreaterThan(0);
  });
});
