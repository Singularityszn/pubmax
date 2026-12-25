import { describe, expect, it } from "vitest";

import {
  legKey,
  measuredLegMinutes,
  routeHeading,
  routeSummaryLine,
  routeTotals,
  walkMinutesBetween,
  type RouteViewStop,
} from "@/lib/planRouteView";

const A: RouteViewStop = {
  venueId: "a", venueName: "A", estimatedPintPricePence: 560, priceKind: "listed",
  pintPriceEvidence: {
    venueId: "a", pence: 560, serving: "pint",
    source: { label: "Pub list", url: "https://example.com", observedAt: "2026-10-02" },
  },
};
const B: RouteViewStop = {
  venueId: "b", venueName: "B", estimatedPintPricePence: 520, priceKind: "listed",
  walkingMinutesFromPrevious: 4, walkFromVenueId: "a",
};
const C: RouteViewStop = {
  venueId: "c", venueName: "C", estimatedPintPricePence: 660, priceKind: "estimated",
  walkingMinutesFromPrevious: 5, walkFromVenueId: "b",
};

describe("the Plan result summary line", () => {
  it("keeps the subtotal without claiming pints when a listed price has no serving evidence", () => {
    expect(routeSummaryLine([A, B])).toBe("2 stops · £10.80 a head · 4 min walk");
  });

  it("shows the known subtotal and keeps the full total unavailable after an unpriced swap", () => {
    const unpriced = { ...C, estimatedPintPricePence: null };
    expect(routeSummaryLine([{ ...A, estimatedPintPricePence: 575 }, { ...B, estimatedPintPricePence: 550 }, unpriced]))
      .toBe("3 stops · £11.25 for 2 priced stops · 9 min walk");
    expect(routeTotals([A, B, unpriced]).pricePence).toBeNull();
  });

  it("keeps unmeasured reports out of route costs and preserves the walk", () => {
    const wine = { ...A, estimatedPintPricePence: null, selectedDrinkPriceEvidence: { pence: 685 } };
    const unpriced = { ...B, estimatedPintPricePence: null };
    expect(routeSummaryLine([wine, unpriced])).toBe("2 stops · 4 min walk");
    expect(routeSummaryLine([wine])).toBe("1 stop");
    expect(routeSummaryLine([{ ...wine, displayPrice: { pence: 685, pint: false } }])).toBe("1 stop");
  });
});

describe("the walk between two stops", () => {
  it("uses the generator's figure only when it was timed from this neighbour", () => {
    expect(walkMinutesBetween(A, B)).toBe(4);
    // A reorder put C after A: C's 5 minutes were from B, so it is not printed.
    expect(walkMinutesBetween(A, C)).toBeNull();
  });

  it("falls back to the walk the map measured for exactly this pair", () => {
    const measured = measuredLegMinutes(["a", "c"], [{ fromIndex: 0, toIndex: 1, distanceKm: 0.7, source: "ors" }]);
    expect(measured.get(legKey("a", "c"))).toBe(9);
    expect(walkMinutesBetween(A, C, measured)).toBe(9);
  });

  it("never prints a straight-line leg as a measured walk", () => {
    const measured = measuredLegMinutes(["a", "c"], [{ fromIndex: 0, toIndex: 1, distanceKm: 0.7, source: "straight" }]);
    expect(measured.size).toBe(0);
    expect(walkMinutesBetween(A, C, measured)).toBeNull();
  });
});

describe("the heading", () => {
  const heading = (daypart: string, areaName: string | null, startInput: string, now: string) =>
    routeHeading({ daypart, areaName, startInput, now: new Date(now) });

  it("runs a night until 05:00 London, so the early hours belong to the evening before", () => {
    // 23:50 on Friday 9 Oct (BST) with a 00:15 start: the same night out.
    expect(heading("evening", "Clapham", "2026-10-10T00:15", "2026-10-09T22:50:00Z")).toBe("Tonight in Clapham");
    // From Wednesday noon, 04:59 on Saturday is still Friday night; 05:00 is Saturday's.
    expect(heading("evening", "Clapham", "2026-10-10T04:59", "2026-10-07T11:00:00Z")).toBe("Friday night in Clapham");
    expect(heading("evening", "Clapham", "2026-10-10T05:00", "2026-10-07T11:00:00Z")).toBe("Saturday night in Clapham");
    // 00:30 BST on 8 Oct is still the night of the 7th, so the 8th's evening is tomorrow.
    expect(heading("evening", "Clapham", "2026-10-08T19:00", "2026-10-07T23:30:00Z")).toBe("Tomorrow night in Clapham");
    expect(heading("evening", "Clapham", "2026-10-08T01:00", "2026-10-07T23:30:00Z")).toBe("Tonight in Clapham");
  });
});
