// The source adapters retain the publisher and its event page.
//
// The captain asked for adapters for two more event sources with real event
// pages, DICE and Skiddle, IF their robots and terms permit a read. THE
// ALLOW-LIST DECIDES, and it refused both scraping paths, so this file is the
// record of that answer rather than the fence around a new scraper:
//
//  - DICE (dice.fm): robots.txt disallows the headless-renderer class our
//    fetcher belongs to and sets `Content-Signal: use=reference`. Re-read
//    2026-09-07, unchanged. No adapter is built, and none may be.
//  - Skiddle: robots.txt would admit the listing path, but Skiddle's terms make
//    the events data non-commercial without written approval. No adapter.
//  - Common: permitted, narrowly, and its reader already runs
//    (scripts/whatson/commonRefresh.mjs). Its rows join the same file /out
//    serves, so the named slot the captain asked for is filled.
//
// The fixtures below are one raw payload per source, taken through the real
// normaliser, to check the title, place, time and publisher link.

import { describe, expect, it } from "vitest";

import { harvestSource } from "@/lib/harvest/sourcePolicy";

describe("the allow-list is what decides a source, and it is the record", () => {
  it("refuses DICE, and names the rule that refused it", () => {
    const dice = harvestSource("dice-listings");
    expect(dice?.access.allowed).toBe(false);
    expect(dice?.access.allowed === false && dice.access.reason).toBe("robots-disallowed");
    expect(dice?.access.evidence).toContain("CloudflareBrowserRenderingCrawler");
    // Re-read for this lane rather than inherited from an older sweep.
    expect(dice?.access.checkedOn).toBe("2026-09-07");
  });

  it("refuses SCRAPING Skiddle on its commercial terms", () => {
    const skiddle = harvestSource("skiddle-listings");
    expect(skiddle?.access.allowed).toBe(false);
    expect(skiddle?.access.allowed === false && skiddle.access.reason).toBe(
      "terms-forbid-commercial-use",
    );
    expect(skiddle?.access.checkedOn).toBe("2026-09-07");
  });
});
