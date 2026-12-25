import { describe, expect, it } from "vitest";

import {
  mergeCommunityPriceSignals,
  type PricedVenueSignal,
} from "@/components/map/communityPriceSignals";
import {
  freshestCommunityPrice,
  freshestPintPrice,
} from "@/components/map/useCommunityPrices";
import {
  type CommunityPrice,
  type CommunityPriceMapCandidate,
} from "@/lib/communityPrice";
import type { DrinkCategory } from "@/lib/drinks";

// The one seam that restamps the map. PubMap hands the merged map to the pins,
// the venue list, the route panel and the sheet, so what this function decides
// is what every surface shows. Pin the things that must never slip:
//
//   • freshest-wins (never backwards)
//   • "a logged price is not a Pint Drop"
//   • "only beer restamps a pin" - pin colours are pint buckets, so a cocktail
//     price must stay on the sheet and never recolour the map
//   • THE TRUST GATE: a lone uncorroborated report must not reach a pin at all
//     while still rendering on the pub's own sheet.

const NOW = Date.UTC(2026, 6, 26, 20, 0, 0);
const MINUTE = 60_000;
const DAY = 86_400_000;

/**
 * A community price. Defaults to CORROBORATED and fresh, because most cases
 * here are about the pre-existing merge rules and would otherwise be testing
 * the trust gate by accident; the gate has its own describe block below.
 */
function price(
  venueId: string,
  priceGbp: number,
  submittedAt: number,
  drinkCategory: DrinkCategory = "beer",
  corroborations = 2,
  mapCandidate?: CommunityPriceMapCandidate,
): CommunityPrice {
  return {
    venueId,
    drinkCategory,
    priceGbp,
    submittedAt,
    source: "community",
    corroborations,
    ...(mapCandidate ? { mapCandidate } : {}),
  };
}

function signals(
  entries: Array<[string, PricedVenueSignal]>,
): Map<string, PricedVenueSignal> {
  return new Map(entries);
}

function merge(
  input: Map<string, PricedVenueSignal>,
  prices: Array<[string, CommunityPrice]>,
) {
  return mergeCommunityPriceSignals(input, new Map(prices));
}

describe("mergeCommunityPriceSignals", () => {
  it("yields to a Pint Drop we know is newer, so the map never steps backwards", () => {
    const input = signals([
      ["v1", { hasPintDrops: true, latestContributorPrice: 5.5, latestContributorAt: NOW - MINUTE }],
    ]);
    const merged = merge(input, [["v1", price("v1", 4.2, NOW - DAY)]]);
    expect(merged.get("v1")?.latestContributorPrice).toBe(5.5);
  });

  it("never restamps from a non-beer submission - pins price pints only", () => {
    const rows = [
      price("v1", 18, NOW - MINUTE, "cocktail"),
      price("v1", 4.2, NOW - DAY),
    ];
    // The pin signal ignores the fresher cocktail and keeps the beer price…
    const pin = freshestPintPrice(rows);
    expect(pin?.priceGbp).toBe(4.2);
    expect(pin?.drinkCategory).toBe("beer");
    // …while the sheet's dated community row still shows the cocktail, named.
    const sheet = freshestCommunityPrice(rows);
    expect(sheet?.priceGbp).toBe(18);
    expect(sheet?.drinkCategory).toBe("cocktail");
  });

  it("leaves untouched venues exactly as they were", () => {
    const other: PricedVenueSignal = { hasPintDrops: true, latestContributorPrice: 7 };
    const merged = merge(
      signals([
        ["v1", { hasPintDrops: false, latestContributorPrice: null }],
        ["v2", other],
      ]),
      [["v1", price("v1", 4.2, NOW - MINUTE)]],
    );
    expect(merged.get("v2")).toBe(other);
  });
});

// The trust gate (captain decision 2026-07-26, review findings F1/F4). These
// are the assertions that stop one account repainting London.
describe("mergeCommunityPriceSignals trust gate", () => {
  const baseline: PricedVenueSignal = { hasPintDrops: false, latestContributorPrice: null };

  it("does NOT restamp a pin from a single uncorroborated report", () => {
    const merged = merge(signals([["v1", baseline]]), [
      ["v1", price("v1", 4.2, NOW - MINUTE, "beer", 1)],
    ]);
    expect(merged.get("v1")?.latestContributorPrice).toBeNull();
  });

  it("restamps once a second independent submitter agrees", () => {
    const merged = merge(signals([["v1", baseline]]), [
      ["v1", price("v1", 4.2, NOW - MINUTE, "beer", 2)],
    ]);
    expect(merged.get("v1")?.latestContributorPrice).toBe(4.2);
  });
});
