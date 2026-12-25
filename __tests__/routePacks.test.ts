import { describe, expect, it } from "vitest";

import { curatedCrawlMapHref, curatedCrawls } from "@/lib/curatedCrawls";
import {
  getRoutePack,
  routePackMapHref,
  routePackPrimaryCrawl,
  routePacks,
} from "@/lib/routePacks";

const curatedIds = new Set(curatedCrawls.map((c) => c.id));

describe("routePacks", () => {
  it("only references real curated crawl ids", () => {
    for (const pack of routePacks) {
      expect(pack.crawlIds.length).toBeGreaterThan(0);
      for (const id of pack.crawlIds) {
        expect(curatedIds.has(id)).toBe(true);
      }
    }
  });

  it("deep-links Old London to Victorian Soho on the map", () => {
    const pack = getRoutePack("old-london");
    expect(pack).toBeDefined();
    const primary = routePackPrimaryCrawl(pack!);
    expect(primary?.id).toBe("victorian-soho");
    const href = routePackMapHref(pack!);
    expect(href).toBe(curatedCrawlMapHref(primary!));
    expect(href).toContain("crawl=victorian-soho");
    expect(href.startsWith("/map?")).toBe(true);
  });
});
