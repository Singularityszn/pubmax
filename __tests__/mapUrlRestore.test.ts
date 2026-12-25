import { describe, expect, it } from "vitest";

import { crawlUrlWriteAllowed, mergeCrawlUrlSearch } from "@/components/map/useCrawlUrl";
import { initialFilters } from "@/components/map/ControlRail";
import { encodeCrawl, type CrawlUrlState } from "@/lib/crawlUrl";

// An address the reader typed wins over stored state.
//
// A saved session put a previous visit's search back on the map, and the URL
// sync then wrote it out: a typed `/map` became `/map?q=Camden`, so a clean
// shared link mutated into somebody's stale search. Restoring the map is fine.
// Rewriting a clean address is not.

function state(overrides: Partial<CrawlUrlState["filters"]> = {}): CrawlUrlState {
  return {
    mode: "suggest",
    filters: { ...initialFilters, query: "Camden", ...overrides },
    builtIds: [],
    selectedVenueId: "",
  };
}

describe("Clean-URL hold — what a restored session may write", () => {
  const restored = encodeCrawl(state());
  const hold = { encodedAtMount: restored };

  it("keeps a table ask until the selected sheet consumes it", () => {
    expect(mergeCrawlUrlSearch("sel=pub", "?sel=pub&offer=1797804000000")).toBe("sel=pub&offer=1797804000000");
    expect(mergeCrawlUrlSearch("sel=pub", "?sel=other&offer=1797804000000")).toBe("sel=pub");
    expect(mergeCrawlUrlSearch("sel=pub", "?sel=pub&table=8")).toBe("sel=pub&table=8");
    expect(mergeCrawlUrlSearch("drink=coffee&sel=cafe", "?sel=cafe&drink=coffee&coffee=latte")).toBe("drink=coffee&sel=cafe&coffee=latte");
    expect(mergeCrawlUrlSearch("drink=coffee&sel=other", "?sel=cafe&drink=coffee&coffee=latte")).toBe("drink=coffee&sel=other");
    expect(mergeCrawlUrlSearch("sel=pub", "?sel=pub")).toBe("sel=pub");
  });

  it("writes nothing while the map still holds only what was restored", () => {
    expect(crawlUrlWriteAllowed(hold, restored)).toBe(false);
  });

  it("writes again as soon as the reader changes something", () => {
    const changed = encodeCrawl(state({ query: "Brixton" }));
    expect(crawlUrlWriteAllowed(hold, changed)).toBe(true);
    // A change that is not the search releases it too, and carries the
    // restored search out with it, because the map really is filtered by it.
    const priced = encodeCrawl(state({ maxPrice: 6 }));
    expect(crawlUrlWriteAllowed(hold, priced)).toBe(true);
    expect(priced).toContain("q=Camden");
  });

  it("keeps a pending curated crawl id in the address", () => {
    expect(mergeCrawlUrlSearch("", "?crawl=leicester-mocktail-crawl", true)).toBe(
      "crawl=leicester-mocktail-crawl",
    );
  });
});
