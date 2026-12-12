import { describe, expect, it } from "vitest";

import { decodeCrawl } from "@/lib/crawlUrl";
import { parseMapAreaArrival } from "@/lib/mapAreaArrival";
import { resolveNightPatch } from "@/lib/nightPatches";
import {
  discoveryIntentCoverageNote,
  discoveryIntentHref,
} from "@/lib/discoveryIntent";

describe("discovery intent links", () => {
  it("keeps Drinks on the chosen city map and points the landing choice at the Pour controls", () => {
    expect(discoveryIntentHref("drinks", "explore-search", "manchester")).toBe(
      "/map/manchester?drink=beer",
    );
    expect(discoveryIntentHref("drinks", "landing", "london")).toBe(
      "#drink-finder",
    );
  });

  it("opens the Shoreditch coffee pilot with a named area, drink and £5 cap", () => {
    const href = discoveryIntentHref("coffee", "explore-search", "manchester");
    const url = new URL(href, "https://pubmaxxing.com");
    const seed = decodeCrawl(url.searchParams);

    expect(url.pathname).toBe("/map");
    expect(seed.filters?.drinkCategory).toBe("coffee");
    expect(seed.drinkMaxPence).toBe(500);
    expect(parseMapAreaArrival(url.search, "london")?.slug).toBe("shoreditch");
  });

  it("opens the Shoreditch Work spots patch in desk mode without a location request", () => {
    const url = new URL(
      discoveryIntentHref("work-spots", "explore-search", "manchester"),
      "https://pubmaxxing.com",
    );

    expect(url.pathname).toBe("/near");
    expect(url.searchParams.get("mode")).toBe("desk");
    expect(resolveNightPatch(url.searchParams.get("patch"))?.id).toBe(
      "shoreditch",
    );
    expect(url.searchParams.has("locate")).toBe(false);
  });

  it("explains when a saved non-London city cannot answer Coffee or Work spots", () => {
    expect(discoveryIntentCoverageNote("manchester")).toContain("London only");
    expect(discoveryIntentCoverageNote("manchester")).toContain("Shoreditch");
  });
});
