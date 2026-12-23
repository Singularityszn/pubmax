import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { HISTORIC_PUB_COUNT } from "@/lib/historicPubCount";
import { metadata as homeMetadata } from "@/app/page";
import { loadAboutStats } from "@/lib/aboutStats";
import { HOME_CARD_SUPPORT } from "@/lib/homeOgCard";
import { loadPricedPubCount } from "@/lib/pricedPubCount.server";
import { loadGroupedVenues } from "@/lib/venueDataset";
import { listedPriceCohort } from "@/lib/pricedPubCount";
import { loadLondonHuntPints, loadRecentCityPintsOrNull } from "@/lib/cheapestHunt.server";
import { loadCheapestPintPack } from "@/lib/cheapestPintPack.server";
import { arrivalAreas, arrivalPubs } from "@/lib/pintIndexArrival";

// The About page and current price reads use their own active datasets.
describe("the /about average uses the priced-pub cohort", () => {
  // Launch review, 30 Oct 2026: the average's base is a subset of the one
  // priced-pub count, never a second "priced pubs" figure beside it.
  it("takes its average over a subset of the pubs the one priced-pub count names", async () => {
    const [stats, priced] = await Promise.all([loadAboutStats(), loadPricedPubCount()]);
    expect(priced.count.listPubs).toBeGreaterThan(0);
    expect(priced.count.pricedPubs).toBeLessThanOrEqual(priced.count.listPubs);
    expect(stats.pubsTracked).toBeLessThanOrEqual(priced.count.pricedPubs);
  });
});

describe("the homepage and /about print one historic-pub count", () => {
  // Site review, 18 Oct 2026: "Historic pubs were quoted as 298 and are now
  // 342." The 298 was typed by hand from a drawing the landing no longer shows.
  it("prints every cited historic pub, the figure /about counts", async () => {
    const stats = await loadAboutStats();
    expect(stats.historicPubsCited).toBeGreaterThan(0);
    expect(HISTORIC_PUB_COUNT).toBe(stats.historicPubsCited);
    expect(homeMetadata.description).toBe(HOME_CARD_SUPPORT);
    expect(homeMetadata.openGraph?.description).toBe(HOME_CARD_SUPPORT);
    expect(homeMetadata.twitter?.description).toBe(HOME_CARD_SUPPORT);
  });
});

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
