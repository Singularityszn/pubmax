import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  agreesWithinTolerance,
  bestCorroboratedRow,
  COMMUNITY_PRICE_CORROBORATION_THRESHOLD,
  COMMUNITY_PRICE_MAX_GBP,
  isCorroborated,
  paintsMap,
  validateCommunityPrice,
  type CommunityPrice,
} from "@/lib/communityPrice";

// The shared trust boundary: the submit UI and /api/price-submit run THIS
// validator, so these cases pin the one contract both sides obey. A price that
// passes here is a price the map may carry; anything else must come back with a
// sentence a person at a bar can act on.

describe("validateCommunityPrice", () => {
  const base = { venueId: "venue-16pnwmm", drinkCategory: "beer" };

  it("accepts what a phone keypad actually produces", () => {
    // A pasted "£4.20", a stray space, and a comma decimal all mean £4.20.
    for (const typed of ["£4.20", " 4.20 ", "4,20"]) {
      const result = validateCommunityPrice({ ...base, priceGbp: typed });
      expect(result.ok, typed).toBe(true);
      if (result.ok) expect(result.value.priceGbp).toBe(4.2);
    }
  });

  it("rejects a price over the ceiling without inventing a correction", () => {
    const result = validateCommunityPrice({ ...base, priceGbp: 99 });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain(`£${COMMUNITY_PRICE_MAX_GBP}`);
  });
});

// The agreement window: when do two reports of the same drink at the same pub
// count as the SAME observation? Getting this wrong is expensive in both
// directions - too tight and nothing ever corroborates, so the community layer
// never reaches the map at all; too loose and two different drinks vouch for
// each other. The rule is "the wider of 50p and 10%", so both the pint case and
// the cocktail case land where a drinker would say they land.
describe("agreesWithinTolerance", () => {
  it("rejects a pint report that is plainly a different drink", () => {
    expect(agreesWithinTolerance(4.2, 4.75)).toBe(false);
    expect(agreesWithinTolerance(4.2, 6)).toBe(false);
    expect(agreesWithinTolerance(4.2, 3.65)).toBe(false);
  });
});

// The two map gates, as predicates. mergeCommunityPriceSignals enforces them;
// these pin the policy itself so a threshold change is a deliberate edit here.
describe("community price map gates", () => {
  it("needs a second independent submitter before a price is corroborated", () => {
    expect(COMMUNITY_PRICE_CORROBORATION_THRESHOLD).toBe(2);
    expect(isCorroborated({ corroborations: 1 })).toBe(false);
    expect(isCorroborated({ corroborations: 2 })).toBe(true);
    // An absent count is the cautious reading, never a free pass.
    expect(isCorroborated({})).toBe(false);
  });
});

// The receipt's stricter question: not "could a figure like this drive the
// map" but "is THIS figure painting it right now". Every refusal here is an
// overclaim the receipt would otherwise make.
describe("paintsMap", () => {
  const now = Date.parse("2026-07-26T20:00:00Z");
  function beer(overrides: Partial<CommunityPrice> = {}): CommunityPrice {
    return {
      venueId: "v1",
      drinkCategory: "beer",
      priceGbp: 4.2,
      submittedAt: now,
      source: "community",
      corroborations: 2,
      ...overrides,
    };
  }

  it("claims the map for a corroborated, current pint with no newer drop", () => {
    expect(paintsMap(beer(), null)).toBe(true);
    expect(paintsMap(beer(), undefined)).toBe(true);
  });

  it("never claims the map for a non-beer figure, however corroborated", () => {
    // Pins and list rows are pint-priced; no amount of confirmation moves a
    // pin for a wine or cocktail figure.
    expect(paintsMap(beer({ drinkCategory: "wine" }), null)).toBe(false);
    expect(paintsMap(beer({ drinkCategory: "cocktail", corroborations: 9 }), null)).toBe(
      false,
    );
  });

  it("does not claim the map while a newer Pint Drop outranks the figure", () => {
    // Same reading as mergeCommunityPriceSignals: only a drop we KNOW is
    // newer outranks; an unknown drop age yields to the dated submission.
    expect(paintsMap(beer(), now + 1)).toBe(false);
    expect(paintsMap(beer(), now - 1)).toBe(true);
  });

  it("does not claim the map when another figure is the category's candidate", () => {
    const contradiction = beer({
      priceGbp: 9,
      corroborations: 1,
      mapCandidate: { priceGbp: 4.2, submittedAt: now - 1, corroborations: 2 },
    });
    // The map is painting the corroborated £4.20, not this £9.00.
    expect(paintsMap(contradiction, null)).toBe(false);
  });

  it("claims the map for a lone account report only where it replaces an estimate", () => {
    const account = beer({ corroborations: 1, accountVerified: true });
    expect(paintsMap(account, null, true)).toBe(true);
    expect(paintsMap(account, null, false)).toBe(false);
    expect(paintsMap(beer({ corroborations: 1 }), null, true)).toBe(false);
  });
});

describe("generated submitted prices", () => {
  it("rejects nonnumeric JSON prices without coercing them into money", () => {
    fc.assert(fc.property(
      fc.oneof(fc.constant(null), fc.boolean(), fc.array(fc.jsonValue()), fc.dictionary(fc.string(), fc.jsonValue())),
      (priceGbp) => {
        expect(validateCommunityPrice({ venueId: "venue-16pnwmm", drinkCategory: "beer", priceGbp }).ok).toBe(false);
      },
    ), { seed: 20261203, numRuns: 1000 });
  });
});

it("chooses the newest independently corroborated price over an older majority", () => {
  const rows = [5, 5, 5, 7, 7].map((priceGbp, index) => ({
    drinkCategory: "beer" as const, priceGbp, submittedAt: index + 1, actor: `person-${index}`,
  }));
  expect(bestCorroboratedRow(rows)?.row.priceGbp).toBe(7);
});
