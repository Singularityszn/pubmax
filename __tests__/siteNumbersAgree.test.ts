import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { HISTORIC_PUB_COUNT } from "@/components/landing/londonMapGeometry";
import { metadata as homeMetadata } from "@/app/page";
import { loadAboutStats } from "@/lib/aboutStats";
import { HOME_CARD_SUPPORT } from "@/lib/homeOgCard";
import { loadLandingHeroData } from "@/lib/landingPubCard.server";
import { loadPricedPubCount } from "@/lib/pricedPubCount.server";
import { loadGroupedVenues } from "@/lib/venueDataset";
import { listedPriceCohort } from "@/lib/pricedPubCount";
import { loadLondonHuntPints } from "@/lib/cheapestHunt.server";
import { arrivalAreas } from "@/lib/pintIndexArrival";

// Site review, 18 Oct 2026: "The numbers disagree with each other. Homepage:
// average listed pint £5.54 across 950 London pubs. About page: average £5.72."
// Each was true over its own cohort, but a trust product cannot contradict
// itself. This test reads the SHIPPED dataset through both pages' own loaders
// and holds them to one figure, so a later change to either cohort fails here
// instead of on stage.

describe("the homepage and /about print one London average", () => {
  it("takes the same pubs and the same mean from the shipped dataset", async () => {
    const [stats, hero] = await Promise.all([loadAboutStats(), loadLandingHeroData()]);
    expect(hero.averages, "the shipped dataset backs a landing figure").toBeTruthy();
    expect(stats.pubsTracked).toBe(hero.averages!.sampleSize);
    expect(stats.averagePint).toBe(hero.averages!.averageGbp);
  });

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

describe("the homepage average after explicit bottles leave", () => {
  it("keeps the real mean on the same population after explicit bottles leave", async () => {
    const pubs = await loadGroupedVenues();
    const cohort = listedPriceCohort(pubs);
    expect(cohort.some((pub) => pub.name === "Bbar")).toBe(false);
    expect(pubs.some((pub) => pub.name === "Bbar")).toBe(true);
    const [stats, hero] = await Promise.all([loadAboutStats(), loadLandingHeroData()]);
    expect(stats.pubsTracked).toBe(cohort.length);
    expect(hero.averages?.sampleSize).toBe(cohort.length);
  });
});


describe("headline cheapest prices", () => {
  it("uses the hunt's eligible prices for About and every borough arrival", async () => {
    const [stats, hunt, venues] = await Promise.all([loadAboutStats(), loadLondonHuntPints(), loadGroupedVenues()]);
    expect(hunt.length).toBeGreaterThan(0);
    expect(stats.cheapestPint).toBe(hunt[0]?.priceGbp);
    const areas = arrivalAreas(venues, hunt);
    expect(areas.length).toBeGreaterThan(0);
    for (const area of areas) {
      expect(hunt.some((pint) => pint.venueId === area.cheapestVenueId && pint.priceGbp === area.cheapestGbp)).toBe(true);
    }
  });
});
