import { describe, it, expect } from "vitest";

import { seedCrawlState } from "@/lib/crawlSeed";
import {
  buildCrawlMapHref,
  encodeCrawl,
  decodeCrawl,
  type CrawlUrlState,
} from "@/lib/crawlUrl";
import { initialFilters } from "@/components/map/ControlRail";

const sample: CrawlUrlState = {
  mode: "build",
  filters: {
    ...initialFilters,
    crawlStyle: "heritage",
    maxPrice: 6,
    stopCount: 5,
    routeWindow: 25,
    requirePintDrops: true,
  },
  builtIds: ["venue-abc", "venue-def"],
  selectedVenueId: "venue-abc",
};

describe("crawlUrl", () => {
  it("preserves hand-built stop order (a reversed route stays reversed)", () => {
    const reversed: CrawlUrlState = { ...sample, builtIds: ["venue-def", "venue-abc"] };
    const decoded = decodeCrawl(new URLSearchParams(encodeCrawl(reversed)));
    expect(decoded.builtIds).toEqual(["venue-def", "venue-abc"]);
    // and the reverse of that round-trips back to the original order
    const back = decodeCrawl(new URLSearchParams(encodeCrawl(sample)));
    expect(back.builtIds).toEqual(["venue-abc", "venue-def"]);
  });

  it("seedCrawlState reproduces the captured state atop defaults", () => {
    const seeded = seedCrawlState(`?${encodeCrawl(sample)}`);
    expect(seeded).toEqual({
      mode: sample.mode,
      filters: sample.filters,
      builtIds: sample.builtIds,
      selectedVenueId: sample.selectedVenueId,
      bandId: "", // additive story-band field, "" when no ?band= in the URL
      altStyle: "pint", // additive alt-style field, defaults to "pint" (issue #31)
      landmarkId: "",
      crawlId: "",
      drinkMaxPence: null,
    });
  });

  it("decodes garbage without throwing and returns a safe partial", () => {
    const garbage = new URLSearchParams(
      "mode=teleport&style=wizard&max=NaN&stops=999&win=-40&pubs=,,&junk=1",
    );
    const decoded = decodeCrawl(garbage);
    // unknown mode/style dropped; empty pubs dropped
    expect(decoded.mode).toBeUndefined();
    expect(decoded.filters?.crawlStyle).toBeUndefined();
    expect(decoded.filters?.maxPrice).toBeUndefined();
    expect(decoded.builtIds).toBeUndefined();
    // out-of-range numbers clamp to slider bounds, never throw
    expect(decoded.filters?.stopCount).toBe(7); // clamped to max 7
    expect(decoded.filters?.routeWindow).toBe(15); // clamped to min 15
  });

  it("leaves closed pubs out of a shared crawl, and opens no crawl when every pub has closed", () => {
    const some = seedCrawlState("?mode=build&pubs=venue-abc,venue-1fabngq,venue-def");
    expect(some).toMatchObject({ mode: "build", builtIds: ["venue-abc", "venue-def"], closedStops: ["venue-1fabngq"] });
    const none = seedCrawlState("?mode=build&pubs=venue-1fabngq,venue-5b95o2");
    expect(none).toMatchObject({ mode: "suggest", builtIds: [], closedStops: ["venue-1fabngq", "venue-5b95o2"] });
    expect(seedCrawlState("?mode=build&pubs=venue-abc,venue-def")).not.toHaveProperty("closedStops");
  });

  describe("buildCrawlMapHref", () => {
    it("keeps a crawl on its own city map and refuses a walk between cities", () => {
      const href = buildCrawlMapHref(["venue-mcr-abc", "venue-mcr-def"]);
      const target = new URL(href!, "http://localhost");
      expect(target.pathname).toBe("/map/manchester");
      expect(target.searchParams.get("pubs")).toBe("venue-mcr-abc,venue-mcr-def");
      expect(buildCrawlMapHref(["venue-abc", "venue-mcr-def"])).toBeNull();
    });

    it("keeps a mixed map and city route on the city map, regardless of stop order", () => {
      for (const ids of [["venue-uk-n1", "venue-mcr-abc"], ["venue-mcr-abc", "venue-uk-n1"]]) {
        const url = new URL(buildCrawlMapHref(ids)!, "http://localhost");
        expect(url.pathname).toBe("/map/manchester");
        expect(url.searchParams.get("pubs")).toBe(ids.join(","));
      }
    });

    it("deep links the whole ordered crawl into build mode", () => {
      const href = buildCrawlMapHref(["venue-abc", "venue-def", "venue-ghi"]);
      expect(href).toMatch(/^\/map\?mode=build&pubs=/);
      // Ordered pub ids round-trip back through the decoder in the same order
      // (URLSearchParams percent-encodes the commas, same as every share link).
      const decoded = decodeCrawl(new URLSearchParams(href!.split("?")[1]));
      expect(decoded.mode).toBe("build");
      expect(decoded.builtIds).toEqual(["venue-abc", "venue-def", "venue-ghi"]);
    });
  });
});
