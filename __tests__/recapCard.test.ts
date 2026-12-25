import { describe, expect, it } from "vitest";

import {
  RECAP_OG_CACHE_HEADERS,
  isApprovedShared,
  recapOgCacheHeaders,
  selectRecapCardData,
  type RecapCardStats,
} from "@/lib/recapCard";
import type { NightStory, NightStoryStatus, NightStoryVisibility } from "@/lib/nightMemory";

function story(
  status: NightStoryStatus,
  visibility: NightStoryVisibility,
  title = "The Bermondsey Loop",
): Pick<NightStory, "id" | "title" | "status" | "visibility"> {
  return { id: "s1", title, status, visibility };
}

const fullStats: RecapCardStats = {
  stopCount: 5,
  pintsLogged: 9,
  boroughsCrossed: 3,
  ending: "get_home",
  cheapestPintGbp: 4.2,
  crew: ["Sam", "Priya"],
  nightDateIso: "2026-07-12T23:30:00.000Z",
};

describe("recap card privacy gate — selectRecapCardData", () => {
  it("renders the FALLBACK for a published-but-private story (no leak)", () => {
    const result = selectRecapCardData({
      story: story("published", "private") as NightStory,
      stats: fullStats,
      nightDate: null,
    });
    expect(result.variant).toBe("fallback");
  });

  it("renders the FALLBACK for an unlisted-but-unpublished (draft) story", () => {
    const result = selectRecapCardData({
      story: story("draft", "unlisted") as NightStory,
      stats: fullStats,
      nightDate: null,
    });
    expect(result.variant).toBe("fallback");
  });
});

describe("recap card — untrusted stat hardening", () => {
  it("drops a non-positive cheapest pint to null (no bogus plaque)", () => {
    const result = selectRecapCardData({
      story: story("published", "public") as NightStory,
      stats: { ...fullStats, cheapestPintGbp: 0 },
      nightDate: null,
    });
    if (result.variant !== "rich") throw new Error("expected rich");
    expect(result.cheapestPint).toBeNull();
  });
});

describe("recap card helpers", () => {
  it("isApprovedShared matches only published + non-private", () => {
    expect(isApprovedShared(story("published", "public"))).toBe(true);
    expect(isApprovedShared(story("published", "unlisted"))).toBe(true);
    expect(isApprovedShared(story("published", "private"))).toBe(false);
    expect(isApprovedShared(story("draft", "public"))).toBe(false);
    expect(isApprovedShared(null)).toBe(false);
  });

  it("uses a shorter shared-cache TTL for the rich (privacy-sensitive) card", () => {
    expect(recapOgCacheHeaders("rich")).toEqual({ "cache-control": RECAP_OG_CACHE_HEADERS.rich });
    expect(recapOgCacheHeaders("fallback")).toEqual({ "cache-control": RECAP_OG_CACHE_HEADERS.fallback });
    const richTtl = Number(/s-maxage=(\d+)/.exec(RECAP_OG_CACHE_HEADERS.rich)?.[1]);
    const fallbackTtl = Number(/s-maxage=(\d+)/.exec(RECAP_OG_CACHE_HEADERS.fallback)?.[1]);
    expect(richTtl).toBeLessThan(fallbackTtl);
  });
});
