import { describe, expect, it } from "vitest";

import {
  type CommunityPrice,
} from "@/lib/communityPrice";
import { type DrinkCategory } from "@/lib/drinks";
import {
  effectiveSubmitCategory,
  holdSubmitCategory,
  missionReceiptFromReadback,
  rankPriceEvidenceMission,
  toPriceEvidenceMissionDto,
  type PriceEvidenceMission,
  type VenueMissionRows,
} from "@/lib/priceEvidenceMissions";

const NOW = Date.parse("2026-08-16T18:00:00.000Z");

function row(
  venueId: string,
  drinkCategory: DrinkCategory,
  overrides: Partial<CommunityPrice> = {},
): CommunityPrice {
  return {
    venueId,
    drinkCategory,
    priceGbp: 4.2,
    submittedAt: NOW - 3_600_000,
    source: "community",
    corroborations: 1,
    ...overrides,
  };
}

function venues(entries: VenueMissionRows[]): VenueMissionRows[] {
  return entries;
}

describe("rankPriceEvidenceMission", () => {
  it("does not invent a mission when every venue read failed", () => {
    const mission = rankPriceEvidenceMission(
      venues([
        { venueId: "venue-a", prices: [], degraded: true },
        { venueId: "venue-b", prices: [], degraded: true },
      ]),
      NOW,
    );
    expect(mission).toBeNull();
  });
});

describe("toPriceEvidenceMissionDto", () => {
  it("drops price, handle, and coordinates if a caller tries to smuggle them", () => {
    const dto = toPriceEvidenceMissionDto({
      venueId: "venue-live",
      reason: "provisional",
      drinkCategory: "beer",
      observedAt: NOW,
      priceGbp: 4.2,
      handle: "night_owl",
      lat: 51.5,
      lng: -0.1,
    } as PriceEvidenceMission & {
      priceGbp: number;
      handle: string;
      lat: number;
      lng: number;
    });
    expect(dto).toEqual({
      venueId: "venue-live",
      reason: "provisional",
      drinkCategory: "beer",
      observedAt: NOW,
    });
  });
});

describe("missionReceiptFromReadback", () => {
  // BATTLE TEST D07. These cases used to assert the defect: a beer receipt
  // worded from `community_prices` corroborations while the sheet's head, chip
  // and drop row wore the Pint Drop lane's own state. Over one pub the two
  // disagreed and the receipt took the stronger word, printing "Price is
  // trusted now." above "Logged once, needs a second drinker". For beer the
  // drop lane decides now, and only the drop lane.

  it("says the price is trusted when the pint lane confirmed it", () => {
    expect(
      missionReceiptFromReadback({
        price: row("venue-live", "beer", { corroborations: 1 }),
        pintTrust: "confirmed",
        now: NOW,
      }),
    ).toEqual({ outcome: "trusted", line: "Price saved." });
  });

  it("REFUSES to call a beer price trusted on community corroborations alone", () => {
    // The exact disagreement the report found: two community actors inside the
    // window, and a pint lane that holds one drop with no independent peer.
    const receipt = missionReceiptFromReadback({
      price: row("venue-live", "beer", { corroborations: 2 }),
      pintTrust: "logged-once",
      now: NOW,
    });
    expect(receipt.outcome).toBe("needs_check");
  });

  it("claims nothing when the pint trust read could not be taken", () => {
    // Null is "we could not look", never "no trust", and it may not fall back
    // to the lane that was wrong however corroborated that lane says it is.
    expect(
      missionReceiptFromReadback({
        price: row("venue-live", "beer", { corroborations: 2 }),
        pintTrust: null,
        now: NOW,
      }),
    ).toEqual({ outcome: "logged", line: "Logged." });
  });

  it("leaves every other drink category on its own community reading", () => {
    // Wine has no pint lane to read, so the community corroboration count is
    // still the honest answer there and this change narrows nothing.
    expect(
      missionReceiptFromReadback({
        price: row("venue-live", "wine", { corroborations: 2 }),
        now: NOW,
      }),
    ).toEqual({ outcome: "trusted", line: "Price saved." });
    expect(
      missionReceiptFromReadback({
        price: row("venue-live", "wine", { corroborations: 1 }),
        now: NOW,
      }).outcome,
    ).toBe("needs_check");
  });
});

describe("the drink a typed price is submitted under", () => {
  it("refuses a mission that arrives after typing began", () => {
    // The reported race: the sheet mounts on the beer lane with the mission
    // read still in flight, the drinker types 5.20, and the mission then
    // answers "wine". The figure stays a beer price.
    const beforeTyping = effectiveSubmitCategory({
      held: null,
      mission: null,
      chosen: "beer",
    });
    expect(beforeTyping).toBe("beer");

    const held = holdSubmitCategory({
      held: null,
      nextPrice: "5.20",
      visible: beforeTyping,
    });
    expect(
      effectiveSubmitCategory({ held, mission: "wine", chosen: "beer" }),
    ).toBe("beer");

    // Once the field is empty again, the mission's own drink leads.
    const released = holdSubmitCategory({ held, nextPrice: "", visible: "beer" });
    expect(
      effectiveSubmitCategory({ held: released, mission: "wine", chosen: "beer" }),
    ).toBe("wine");
  });
});
