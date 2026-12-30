import { describe, expect, it } from "vitest";

import { loadAboutStats } from "@/lib/aboutStats";
import { loadGroupedVenues } from "@/lib/venueDataset";
import { listedPriceCohort } from "@/lib/pricedPubCount";
import { loadLondonHuntPints, loadRecentCityPintsOrNull } from "@/lib/cheapestHunt.server";
import { loadCheapestPintPack } from "@/lib/cheapestPintPack.server";
import { arrivalAreas, arrivalPubs } from "@/lib/pintIndexArrival";

describe("the /about average after explicit bottles leave", () => {
  it("keeps the real mean on the same population after explicit bottles leave", async () => {
    const pubs = await loadGroupedVenues();
    const cohort = listedPriceCohort(pubs);
    expect(cohort.some((pub) => pub.name === "Bbar")).toBe(false);
    expect(pubs.some((pub) => pub.name === "Bbar")).toBe(true);
    const stats = await loadAboutStats();
    expect(stats.pubsTracked).toBe(cohort.length);
  });
});

describe("headline cheapest prices", () => {
  it("prints the map card's recent cheapest pint on About, and the hunt's prices on every borough arrival", async () => {
    const [stats, recent, pack, hunt, venues] = await Promise.all([
      loadAboutStats(), loadRecentCityPintsOrNull("london"), loadCheapestPintPack("london", "top"), loadLondonHuntPints(), loadGroupedVenues(),
    ]);
    expect(recent?.length).toBeGreaterThan(0);
    expect(stats.cheapestPint).toBe(recent?.[0]?.priceGbp);
    expect(stats.cheapestPint).toBe(pack?.rows[0]?.priceGbp);
    expect(hunt.length).toBeGreaterThan(0);
    const areas = arrivalAreas(arrivalPubs(venues, hunt));
    expect(areas.length).toBeGreaterThan(0);
    for (const area of areas) {
      expect(hunt.some((pint) => pint.venueId === area.cheapestVenueId && pint.priceGbp === area.cheapestGbp)).toBe(true);
    }
  });
});
