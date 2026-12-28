import { describe, it, expect } from "vitest";

import { computeThenVsNow, type ThenVsNowDrop } from "@/lib/thenVsNow";
import type { Venue } from "@/lib/venues";
import { defined } from "@/__tests__/helpers/defined";

// computeThenVsNow only reads id/name/cheapestPrice, so a partial cast keeps the
// fixtures readable without spelling out every Venue field.
function v(
  over: Partial<Venue> & { id: string; name: string; cheapestPrice: number | null },
): Venue {
  return { primaryBorough: "", visibleBoroughs: [], cheapestPint: "", ...over } as Venue;
}

function drop(over: Partial<ThenVsNowDrop> & { venueId: string }): ThenVsNowDrop {
  return { priceGbp: null, drink: "Lager", provenance: "contributor", era: "", createdAt: "2026-06-01T00:00:00.000Z", ...over };
}

const NOW = Date.parse("2026-06-06T12:00:00Z");

describe("computeThenVsNow", () => {
  it("uses the latest recent pint, ignoring halves and memories logged later", () => {
    const venues = [v({ id: "a", name: "Arms", cheapestPrice: 6 })];
    const drops = [
      drop({ venueId: "a", measure: "half", priceGbp: 3, createdAt: "2026-06-02T00:00:00Z" }),
      drop({ venueId: "a", era: "Family story", priceGbp: 1, createdAt: "2026-06-03T00:00:00Z" }),
      drop({ venueId: "a", priceGbp: 4, createdAt: "2026-02-02T00:00:00Z" }),
    ];
    expect(computeThenVsNow(venues, drops, 8, NOW)).toEqual([]);
    drops.push(drop({ venueId: "a", priceGbp: 5.5 }));
    expect(computeThenVsNow(venues, drops, 8, NOW)).toMatchObject([{ nowGbp: 5.5, deltaGbp: -0.5 }]);
  });
  it("needs BOTH a baseline price and a priced community drop", () => {
    const venues = [
      v({ id: "both", name: "Both", cheapestPrice: 5 }),
      v({ id: "no-then", name: "No baseline", cheapestPrice: null }),
      v({ id: "no-now", name: "No community price", cheapestPrice: 6 }),
      v({ id: "now-null", name: "Community note only", cheapestPrice: 4 }),
    ];
    const drops = [
      drop({ venueId: "both", priceGbp: 6 }),
      drop({ venueId: "no-then", priceGbp: 7 }), // has "now" but no "then"
      // "no-now" has no drop at all
      drop({ venueId: "now-null", priceGbp: null }), // drop exists but carries no price
    ];

    const items = computeThenVsNow(venues, drops, 8, NOW);
    expect(items.map((i) => i.venueId)).toEqual(["both"]);
    expect(items[0]).toMatchObject({ venueName: "Both", thenGbp: 5, nowGbp: 6 });
  });

  it("uses the MOST-RECENT priced drop as 'now'", () => {
    const venues = [v({ id: "a", name: "Anchor", cheapestPrice: 5 })];
    const drops = [
      drop({ venueId: "a", priceGbp: 5.5, createdAt: "2026-06-01T00:00:00.000Z" }),
      drop({ venueId: "a", priceGbp: 8, createdAt: "2026-06-04T00:00:00.000Z" }), // newest
      drop({ venueId: "a", priceGbp: 6, createdAt: "2026-06-02T00:00:00.000Z" }),
    ];

    const [item] = computeThenVsNow(venues, drops, 8, NOW);
    expect(defined(item).nowGbp).toBe(8);
    expect(defined(item).deltaGbp).toBe(3);
  });

  it("computes delta/pct sign correctly for both directions", () => {
    const venues = [
      v({ id: "up", name: "Dearer", cheapestPrice: 4 }),
      v({ id: "down", name: "Cheaper", cheapestPrice: 8 }),
    ];
    const drops = [
      drop({ venueId: "up", priceGbp: 5 }), // +£1 → +25%
      drop({ venueId: "down", priceGbp: 6 }), // -£2 → -25%
    ];

    const items = computeThenVsNow(venues, drops, 8, NOW);
    const up = items.find((i) => i.venueId === "up")!;
    const down = items.find((i) => i.venueId === "down")!;

    expect(up.deltaGbp).toBe(1);
    expect(up.pct).toBeCloseTo(25);
    expect(down.deltaGbp).toBe(-2);
    expect(down.pct).toBeCloseTo(-25);
  });
});
