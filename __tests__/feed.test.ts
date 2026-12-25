import { describe, expect, it } from "vitest";

import {
  buildBarTab,
  normalizePintDrop,
  type PintDropDTO,
} from "@/lib/feed";

// A minimal valid public DTO; overrides let each test vary one field.
function dto(overrides: Partial<PintDropDTO> = {}): PintDropDTO {
  return {
    id: "d1",
    handle: "old_ken",
    priceGbp: 4.5,
    drink: "Guinness",
    passedDownNote: "My grandad drank here in the 70s.",
    era: "1970s",
    provenance: "contributor",
    venueId: "venue-abc",
    createdAt: "2026-07-05T20:00:00.000Z",
    vibeTags: ["cheap", "old local"],
    pintPhotoUrl: "https://cdn.example/pint.jpg",
    venuePhotoUrl: "https://cdn.example/venue.jpg",
    ...overrides,
  };
}

describe("normalizePintDrop", () => {
  it("preserves the server's contributor badge without inferring one", () => {
    expect(normalizePintDrop(dto({ verifiedContributor: true })).verifiedContributor).toBe(true);
    expect(normalizePintDrop(dto()).verifiedContributor).toBeUndefined();
    const tab = buildBarTab([
      normalizePintDrop(dto({ verifiedContributor: true })),
      normalizePintDrop(dto({ id: "unmarked" })),
    ]);
    expect(tab.tiles[0]?.verifiedContributor).toBe(true);
    expect(tab.tiles[1]?.verifiedContributor).toBeUndefined();
  });
  it("maps every documented field onto the normalized shape", () => {
    const feedItem = normalizePintDrop(dto());
    expect(feedItem.type).toBe("pint_drop");
    expect(feedItem.id).toBe("d1");
    expect(feedItem.handle).toBe("old_ken");
    expect(feedItem.venueId).toBe("venue-abc");
    expect(feedItem.priceGbp).toBe(4.5);
    expect(feedItem.caption).toBe("My grandad drank here in the 70s.");
    expect(feedItem.vibeTags).toEqual(["cheap", "old local"]);
    expect(feedItem.provenance).toBe("contributor");
    expect(feedItem.era).toBe("1970s");
    expect(feedItem.createdAt).toBe("2026-07-05T20:00:00.000Z");
  });

  it("collects non-null photo URLs, pint before venue", () => {
    expect(normalizePintDrop(dto()).photoUrls).toEqual([
      "https://cdn.example/pint.jpg",
      "https://cdn.example/venue.jpg",
    ]);
  });

  it("drops null/empty photo URLs and yields an empty array when text-only", () => {
    expect(
      normalizePintDrop(dto({ pintPhotoUrl: null, venuePhotoUrl: "" })).photoUrls,
    ).toEqual([]);
    expect(
      normalizePintDrop(dto({ pintPhotoUrl: null, venuePhotoUrl: "https://x/v.jpg" }))
        .photoUrls,
    ).toEqual(["https://x/v.jpg"]);
  });

  it("coerces a missing vibeTags/priceGbp to safe defaults", () => {
    const feedItem = normalizePintDrop(
      dto({ vibeTags: undefined, priceGbp: null }),
    );
    expect(feedItem.vibeTags).toEqual([]);
    expect(feedItem.priceGbp).toBeNull();
  });

  it("uses the server-resolved venueName + venueMapUrl when present", () => {
    const feedItem = normalizePintDrop(
      dto({ venueName: "The Blind Beggar", venueMapUrl: "/map?sel=venue-abc" }),
    );
    expect(feedItem.venueName).toBe("The Blind Beggar");
    expect(feedItem.venueMapUrl).toBe("/map?sel=venue-abc");
  });

  it("never surfaces a raw venue id: falls back to a friendly label + map link", () => {
    const feedItem = normalizePintDrop(
      dto({ venueId: "venue-1ufn31x", venueName: undefined, venueMapUrl: undefined }),
    );
    // The friendly fallback, never the raw id.
    expect(feedItem.venueName).toBe("A London pub");
    expect(feedItem.venueName).not.toContain("venue-");
    // A usable map link is still reconstructed from the id.
    expect(feedItem.venueMapUrl).toBe("/map?sel=venue-1ufn31x");
  });

  it("reconstructs city-scoped map links for prefixed venue ids", () => {
    const feedItem = normalizePintDrop(
      dto({ venueId: "venue-oxf-16404bl", venueName: undefined, venueMapUrl: undefined }),
    );

    expect(feedItem.venueMapUrl).toBe("/map/oxford?sel=venue-oxf-16404bl");
  });

  it("treats a blank venueName as unresolved and uses the fallback", () => {
    const feedItem = normalizePintDrop(dto({ venueName: "   " }));
    expect(feedItem.venueName).toBe("A London pub");
  });
});
