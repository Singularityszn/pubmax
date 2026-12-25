import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import VenueDrinkPrices, { VenueDrinkAbsence } from "@/components/map/VenueDrinkPrices";
import { drinkLensEmptyVenueNote } from "@/lib/mapExperienceLens";
import type { CommunityPricesState } from "@/components/map/useCommunityPrices";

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

  it("omits an empty-price line when another price is shown", () => {
    const html = renderToStaticMarkup(createElement(VenueDrinkAbsence, LANE));
    expect(html).toBe("");
    expect(render(true)).not.toContain(drinkLensEmptyVenueNote("beer", "ready"));
  });
});
