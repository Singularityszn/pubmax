import { describe, expect, it } from "vitest";

import {
  hoverCardCopy,
  withBoundedHoverDetailCache,
  hoverImageUrlFor,
} from "@/components/map/canvas/hoverCard";
import type { FailedHoverImage } from "@/components/map/canvas/types";
import type { VenueSignal } from "@/lib/venueSignal";
import type { Venue } from "@/lib/venues";
import { proxiedVenueImageUrl } from "@/lib/venueImages";

describe("hover card price selection", () => {
  it.each([
    [{ latestContributorPrice: 5.5, cheapestPrice: 6 }, { latestContributorPrice: 4.5 }, null, 4.5],
    [{ latestContributorPrice: 5.5, cheapestPrice: 6 }, undefined, null, 5.5],
    [{ cheapestPrice: 6, sourcedPrice: { observedAt: "2026-11-09" } }, undefined, { cheapestPrice: 7 }, 6],
    [{ cheapestPrice: 5 }, undefined, null, 5],
    [{}, undefined, { cheapestPrice: 7 }, 7],
  ] as const)("keeps the selected amount without price attribution", (venue, signal, detail, expected) => {
    const copy = hoverCardCopy(venue as Venue, signal as VenueSignal | undefined, detail as Venue | null);
    expect(copy.price).toBe(expected);
    expect(copy.availabilityNote).toBe("");
  });

  it("keeps the detail door when no price is known", () => {
    const copy = hoverCardCopy({} as Venue, undefined, null);
    expect(copy.price).toBeNull();
    expect(copy.availabilityNote).toBe("Tap for detail");
  });
});

describe("hoverCardCopy", () => {
  it("omits the publisher and read date for a priced drink lens", () => {
    const copy = hoverCardCopy({ kind: "pub" } as Venue, undefined, null, false, {
      venueId: "pub-1", category: "wine", categoryLabel: "Wine", priceGbp: 5.2,
      source: "sourced-anchor", observedAt: "2026-11-09", sourceUrl: "https://example.com/menu",
    });
    expect(copy.price).toBe(5.2);
    expect(copy.priceSuffix).toBe("Wine");
    expect(copy.availabilityNote).toBe("");
    expect(JSON.stringify(copy)).not.toMatch(/example.com|2026-11-09|Sourced/);
  });

  it("uses cocktail anchor metadata and ignores Pint Drop signals for bars", () => {
    const copy = hoverCardCopy(
      {
        kind: "bar",
        cheapestPrice: 25,
        anchorLabel: "Welcome to The Savoy",
        anchorObservedAt: "2026-07-26",
        anchorSourceUrl:
          "https://www.thesavoylondon.com/restaurants-and-bars/american-bar",
      } as Venue,
      {
        hasPintDrops: true,
        latestContributorPrice: 4.5,
        latestContributorAt: Date.now(),
      },
      null,
    );

    expect(copy).toEqual({
      venueTypeLabel: "Bar",
      price: 25,
      // An anchor is not a pint, so it wears no price band (lib/priceBand.ts).
      priceBand: null,
      priceSuffix: "Welcome to The Savoy",
      availabilityNote: "",
      detailLabel: "venue detail",
      // A bar is not a pint surface, so it can never wear the pint-report badge.
      pendingNote: "",
    });
    expect(copy.priceSuffix).not.toContain("pint");
  });

  it("uses the large doner anchor label for late-food venues", () => {
    const copy = hoverCardCopy(
      {
        kind: "food",
        cheapestPrice: 15,
        anchorLabel: "Large lamb doner",
        anchorObservedAt: "2026-07-26",
        anchorSourceUrl: "https://tbtk.co.uk/",
      } as Venue,
      undefined,
      null,
    );

    expect(copy.venueTypeLabel).toBe("Late food");
    expect(copy.price).toBe(15);
    expect(copy.priceSuffix).toBe("Large lamb doner");
    expect(copy.availabilityNote).toBe("");
  });

  it("explains a provisional badge without touching the price line", () => {
    const pub = { kind: "pub", cheapestPrice: 5 } as Venue;
    const quiet = hoverCardCopy(pub, undefined, null);
    const marked = hoverCardCopy(pub, undefined, null, true);

    expect(quiet.pendingNote).toBe("");
    expect(marked.pendingNote).not.toBe("");
    expect(marked.pendingNote).not.toMatch(/needs a second|so far|may have changed|confirm/i);
    expect(marked.price).toBe(quiet.price);
    expect(marked.availabilityNote).toBe(quiet.availabilityNote);
  });

  it("shows a no-alcohol figure without any pint framing", () => {
    const copy = hoverCardCopy(
      { kind: "pub", cheapestPrice: 6 } as Venue,
      {
        hasPintDrops: true,
        latestContributorPrice: 5,
      },
      null,
      true,
      {
        venueId: "pub-1",
        category: "soft-drink",
        categoryLabel: "Soft drink",
        priceGbp: 3.2,
        submittedAt: Date.now(),
        source: "community",
      },
    );

    expect(copy.price).toBe(3.2);
    expect(copy.priceSuffix).toBe("Soft drink");
    expect(copy.availabilityNote).toBe("");
    expect(copy.pendingNote).toBe("");
    expect(JSON.stringify(copy)).not.toContain("pint");
  });

  it("uses honest silence when an experience view has no price", () => {
    const copy = hoverCardCopy(
      { kind: "pub", cheapestPrice: 6 } as Venue,
      undefined,
      null,
      false,
      null,
    );

    expect(copy.price).toBeNull();
    expect(copy.availabilityNote).toBe("No price logged for this view");
    expect(JSON.stringify(copy)).not.toContain("cheapest pint");
  });

  // This card is the only per-pin price sentence a desktop reader gets
  // (.mobileVenuePeekSummary is display:none above 641px), so it owes the
  // same three findings the list, the sheet and the legend now tell.
  it("names the selected drink rather than calling it this view", () => {
    const copy = hoverCardCopy(
      { kind: "pub", cheapestPrice: 6 } as Venue,
      undefined,
      null,
      false,
      null,
      "whisky",
    );

    expect(copy.priceSuffix).toBe("for whisky");
    expect(copy.availabilityNote).toBe("No matching whisky price");
  });

  it("never settles an unread or truncated index as none logged here", () => {
    const degraded = hoverCardCopy(
      { kind: "pub" } as Venue,
      undefined,
      null,
      false,
      null,
      "whisky",
      "degraded",
    );
    expect(degraded.availabilityNote).toBe("Whisky price could not be read");
    expect(degraded.availabilityNote).not.toContain("logged");

    const partial = hoverCardCopy(
      { kind: "pub" } as Venue,
      undefined,
      null,
      false,
      null,
      "whisky",
      "partial",
    );
    expect(partial.availabilityNote).toBe("No whisky price in what we read");

    const loading = hoverCardCopy(
      { kind: "pub" } as Venue,
      undefined,
      null,
      false,
      null,
      "whisky",
      "loading",
    );
    expect(loading.availabilityNote).toBe("Whisky price not read yet");
  });

  it("keeps a real figure whatever the index managed", () => {
    const copy = hoverCardCopy(
      { kind: "pub" } as Venue,
      undefined,
      null,
      false,
      {
        venueId: "v",
        category: "whisky",
        categoryLabel: "Whisky",
        priceGbp: 6,
        submittedAt: Date.now(),
        source: "community",
      },
      "whisky",
      "degraded",
    );
    expect(copy.price).toBe(6);
    expect(copy.availabilityNote).toBe("");
  });
});

describe("withBoundedHoverDetailCache", () => {
  it("moves a re-inserted id to newest", () => {
    let cache = new Map<string, Venue | null>();
    cache = withBoundedHoverDetailCache(cache, "a", null);
    cache = withBoundedHoverDetailCache(cache, "b", null);
    cache = withBoundedHoverDetailCache(cache, "a", null);
    expect([...cache.keys()]).toEqual(["b", "a"]);
  });

  it("caps the size at 24, evicting the oldest", () => {
    let cache = new Map<string, Venue | null>();
    for (let i = 0; i < 30; i++) {
      cache = withBoundedHoverDetailCache(cache, `id-${i}`, null);
    }
    expect(cache.size).toBe(24);
    expect(cache.has("id-0")).toBe(false);
    expect(cache.has("id-29")).toBe(true);
  });
});

describe("hoverImageUrlFor", () => {
  it("returns '' when the failed image matches the hovered id + url", () => {
    const detail = { imageUrl: "http://example.com/x.jpg" } as Venue;
    const src = proxiedVenueImageUrl("http://example.com/x.jpg");
    const failed: FailedHoverImage = { venueId: "v1", url: src };
    expect(hoverImageUrlFor(detail, failed, "v1")).toBe("");
  });

  it("returns the proxied src otherwise", () => {
    const detail = { imageUrl: "http://example.com/x.jpg" } as Venue;
    const src = proxiedVenueImageUrl("http://example.com/x.jpg");
    expect(hoverImageUrlFor(detail, null, "v1")).toBe(src);
  });
});
