import { describe, expect, it } from "vitest";

import {
  hoverCardCopy,
} from "@/components/map/canvas/hoverCard";
import type { VenueSignal } from "@/lib/venueSignal";
import type { Venue } from "@/lib/venues";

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
});

describe("hoverCardCopy", () => {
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
});
