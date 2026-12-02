import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, onTestFinished, vi } from "vitest";

import VenueDrinkPrices, { VenueDrinkAbsence } from "@/components/map/VenueDrinkPrices";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";

// The sheet said "No beer price logged here yet." directly above a listed beer
// price. With a figure nobody logged on screen, the block holds its line and
// the one under the price says no DRINKER has logged one, so it never denies
// the price beside it.

const LANE = {
  rows: [],
  activeLane: "beer",
  laneNoun: "beer",
  readStatus: "ready",
} as const;

function render(absenceBelowPrice?: boolean): string {
  return renderToStaticMarkup(
    createElement(VenueDrinkPrices, {
      ...LANE,
      venueId: "venue-1",
      venueName: "The Lamb",
      absenceBelowPrice,
      communityPrices: {} as CommunityPricesState,
      onLogPrice: () => {},
      canLog: false,
    }),
  );
}

describe("VenueDrinkPrices absence line", () => {
  it.each(["beer", "wine"] as const)("preserves each price's age when %s leads", (activeLane) => {
    const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-02T12:00:00Z"));
    onTestFinished(() => clock.mockRestore());
    const html = renderToStaticMarkup(createElement(VenueDrinkPrices, {
      ...LANE,
      activeLane,
      venueId: "venue-1",
      venueName: "The Lamb",
      rows: [
        { venueId: "venue-1", drinkCategory: "beer", priceGbp: 4.5, submittedAt: Date.parse("2026-10-01"), source: "community", corroborations: 2 },
        { venueId: "venue-1", drinkCategory: "wine", priceGbp: 6, submittedAt: Date.parse("2026-12-01"), source: "community", corroborations: 2 },
      ],
      communityPrices: {} as CommunityPricesState,
      onLogPrice: () => {},
      canLog: false,
    }));
    expect(html).toMatch(/priceBadge--aging[^>]*>£4\.50<span class="sr-only"> · may have changed<\/span>/);
    expect(html).toContain("£6.00</span>");
    expect(html.match(/may have changed/g)).toHaveLength(1);
    expect(html).not.toMatch(/2026-10-01|2026-12-01|<time/);
  });

  it("says no drinker has logged one when another price is shown", () => {
    const html = renderToStaticMarkup(createElement(VenueDrinkAbsence, LANE));
    expect(html).toContain("No beer price logged by a drinker here yet.");
    expect(render(true)).not.toContain("price logged");
  });

  it("keeps the plain line when no other price is shown", () => {
    expect(render()).toContain("No beer price logged here yet.");
    expect(render(false)).not.toContain("by a drinker");
  });
});
