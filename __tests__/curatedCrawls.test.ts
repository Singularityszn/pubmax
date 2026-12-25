import { describe, expect, it } from "vitest";

import {
  crawlShareMapHref,
  curatedCrawls,
} from "@/lib/curatedCrawls";
import { listEnabledCities } from "@/lib/cities";
import { curatedCrawlsForCityAsync } from "@/lib/cityStoryCatalog.async";
import { isVerifiedClosedVenue } from "@/lib/verifiedClosedPubs";
import { seedCrawlState } from "@/lib/crawlSeed";
import { groupVenuePrices, type VenuePrice } from "@/lib/venues";
import { PINT_DATASET as dataset } from "./helpers/bundledData";
import { curatedCrawlsForBandIn, placeStoryMapHrefIn } from "@/lib/curatedCrawlStoryLinks";

// Recompute venue ids from the dataset exactly as the app does, so a re-export
// that moves a venue is caught here instead of 404-ing a curated crawl.
const venues = groupVenuePrices(dataset as VenuePrice[]);
const venueById = new Map(venues.map((venue) => [venue.id, venue]));

describe("curated crawls", () => {

  it("keeps a story link in the chosen city's catalogue and preserves the London fallback", () => {
    const crawl = curatedCrawls.find((entry) => entry.placeStoryBandId === "river-history")!;
    expect(curatedCrawlsForBandIn("river-history", [crawl])).toEqual([crawl]);
    const local = new URL(placeStoryMapHrefIn("river-history", crawl.id, "london", [crawl]), "https://pubmaxxing.com");
    expect(local.searchParams.get("crawl")).toBe(crawl.id);
    expect(local.searchParams.get("pubs")).toBe(crawl.venueIds.join(","));
    const otherCity = new URL(placeStoryMapHrefIn("river-history", crawl.id, "manchester", [], curatedCrawls), "https://pubmaxxing.com");
    expect(otherCity.pathname).toBe("/map/manchester");
    expect(otherCity.searchParams.has("crawl")).toBe(false);
    const fallback = new URL(placeStoryMapHrefIn("river-history", crawl.id, undefined, [], curatedCrawls), "https://pubmaxxing.com");
    expect(fallback.searchParams.get("crawl")).toBe(crawl.id);
  });

  it("every venueId resolves to a real venue in the dataset", () => {
    for (const crawl of curatedCrawls) {
      for (const venueId of crawl.venueIds) {
        expect(
          venueById.get(venueId),
          `crawl ${crawl.id} points at missing venue ${venueId}`,
        ).toBeDefined();
      }
      // No repeated stops within a crawl.
      expect(new Set(crawl.venueIds).size, `${crawl.id} has duplicate stops`).toBe(
        crawl.venueIds.length,
      );
    }
  });

  it("sends nobody to a pub on our closure list, in any city", async () => {
    const cities = await Promise.all(listEnabledCities().map(({ id }) => curatedCrawlsForCityAsync(id)));
    const crawls = cities.flat();
    expect(crawls).toEqual(expect.arrayContaining(curatedCrawls));
    expect(crawls.length).toBeGreaterThan(curatedCrawls.length);
    const closed = crawls.flatMap(({ id, venueIds }) =>
      venueIds.filter(isVerifiedClosedVenue).map((venueId) => `${id}: ${venueId}`));
    expect(closed, "Take the closed pub out of the written walk, and correct the number of pubs in its words. Until then the map skips a stop number and draws no line.").toEqual([]);
  });

  it("builds a shareable crawl map URL with pubs and optional band (Wave H1)", () => {
    const riverside = curatedCrawls.find((c) => c.id === "riverside-heritage");
    expect(riverside).toBeDefined();
    const href = crawlShareMapHref({
      venueIds: riverside!.venueIds,
      placeStoryBandId: riverside!.placeStoryBandId,
      crawlId: riverside!.id,
    });
    expect(href.startsWith("/map?")).toBe(true);
    expect(href).toContain("mode=build");
    expect(href).toContain("pubs=");
    expect(href).toContain("crawl=riverside-heritage");
    expect(href).toContain("band=thames-industrial");
    expect(href).toContain(riverside!.venueIds[0]);
  });

  it("keeps a Top shelf Beer choice through a completed route share and reopen", () => {
    const href = crawlShareMapHref({
      venueIds: ["venue-a", "venue-b"],
      drinkSelection: { drinkCategory: "beer", drinkBrand: "", drinkSubtype: "", topShelfOnly: true },
    });
    const url = new URL(href, "https://pubmaxxing.com");
    expect(url.searchParams.get("drink")).toBe("beer");
    expect(url.searchParams.get("topshelf")).toBe("1");
    const reopened = seedCrawlState(url.search);
    expect(reopened.filters.drinkCategory).toBe("beer");
    expect(reopened.filters.topShelfOnly).toBe(true);
    expect(reopened.builtIds).toEqual(["venue-a", "venue-b"]);
  });
});
