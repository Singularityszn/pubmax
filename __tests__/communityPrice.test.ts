import fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  agreesWithinTolerance,
  bestCorroboratedRow,
  communityReachNote,
  COMMUNITY_PRICE_CORROBORATION_THRESHOLD,
  COMMUNITY_PRICE_MAX_GBP,
  COMMUNITY_PRICE_MIN_GBP,
  drivesMap,
  formatPriceDay,
  isCorroborated,
  mapCandidateOf,
  paintsMap,
  submitCategoryLabel,
  SUBMITTABLE_DRINK_CATEGORIES,
  validateCommunityPrice,
  type CommunityPrice,
} from "@/lib/communityPrice";
import {
  isMapLensDrinkCategory,
  MAP_LENS_DRINK_CATEGORIES,
} from "@/lib/drinks";

// The shared trust boundary: the submit UI and /api/price-submit run THIS
// validator, so these cases pin the one contract both sides obey. A price that
// passes here is a price the map may carry; anything else must come back with a
// sentence a person at a bar can act on.

describe("validateCommunityPrice", () => {
  const base = { venueId: "venue-16pnwmm", drinkCategory: "beer" };

  it("accepts a plain price and normalises it to whole pennies", () => {
    const result = validateCommunityPrice({ ...base, priceGbp: 4.204 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual({
      venueId: "venue-16pnwmm",
      drinkCategory: "beer",
      priceGbp: 4.2,
    });
  });

  it("accepts what a phone keypad actually produces", () => {
    // A pasted "£4.20", a stray space, and a comma decimal all mean £4.20.
    for (const typed of ["£4.20", " 4.20 ", "4,20"]) {
      const result = validateCommunityPrice({ ...base, priceGbp: typed });
      expect(result.ok, typed).toBe(true);
      if (result.ok) expect(result.value.priceGbp).toBe(4.2);
    }
  });

  it("rejects a price under the floor and offers the dropped-digit reading", () => {
    // £4.50 typed as £0.45 is the classic fat-finger - say so rather than
    // naming a constraint.
    const result = validateCommunityPrice({ ...base, priceGbp: 0.45 });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain(`Under £${COMMUNITY_PRICE_MIN_GBP}`);
    expect(result.error).toContain("£4.50");
  });

  it("rejects a price over the ceiling without inventing a correction", () => {
    const result = validateCommunityPrice({ ...base, priceGbp: 99 });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toContain(`£${COMMUNITY_PRICE_MAX_GBP}`);
  });

  it("writes Irish venue validation messages in euros", () => {
    const irish = { venueId: "venue-ie-r3", drinkCategory: "beer" };
    const low = validateCommunityPrice({ ...irish, priceGbp: 0.45 });
    expect(low.ok).toBe(false);
    if (!low.ok) {
      expect(low.error).toContain("Under €1");
      expect(low.error).toContain("€4.50");
    }
    const high = validateCommunityPrice({ ...irish, priceGbp: 99 });
    expect(high.ok).toBe(false);
    if (!high.ok) expect(high.error).toContain("€30");
  });

  it("holds the boundaries themselves inside the envelope", () => {
    expect(validateCommunityPrice({ ...base, priceGbp: COMMUNITY_PRICE_MIN_GBP }).ok).toBe(true);
    expect(validateCommunityPrice({ ...base, priceGbp: COMMUNITY_PRICE_MAX_GBP }).ok).toBe(true);
    expect(validateCommunityPrice({ ...base, priceGbp: 0.99 }).ok).toBe(false);
    expect(validateCommunityPrice({ ...base, priceGbp: 30.01 }).ok).toBe(false);
  });

  it("requires a venue, a known drink category, and a numeric price", () => {
    expect(validateCommunityPrice({ ...base, venueId: "  ", priceGbp: 4.2 })).toEqual({
      ok: false,
      error: "Choose a venue.",
    });
    expect(validateCommunityPrice({ ...base, drinkCategory: "mead", priceGbp: 4.2 })).toEqual({
      ok: false,
      error: "Pick what you're drinking.",
    });
    expect(validateCommunityPrice({ ...base, priceGbp: "abc" }).ok).toBe(false);
    expect(validateCommunityPrice({ ...base, priceGbp: "" }).ok).toBe(false);
    expect(validateCommunityPrice(null).ok).toBe(false);
  });

  it("strips control characters and caps an oversized venue id", () => {
    const result = validateCommunityPrice({
      venueId: `venue-\u0007abc${"x".repeat(200)}`,
      drinkCategory: "wine",
      priceGbp: 8,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.venueId).not.toContain("\u0007");
    expect(result.value.venueId.length).toBe(64);
  });

  it("accepts every category the submit surface offers", () => {
    for (const category of SUBMITTABLE_DRINK_CATEGORIES) {
      const result = validateCommunityPrice({ ...base, drinkCategory: category, priceGbp: 6 });
      expect(result.ok, category).toBe(true);
      expect(submitCategoryLabel(category)).toBeTruthy();
    }
  });

  it("lets a person log a soft drink, coffee and an alcohol-free pint", () => {
    expect(SUBMITTABLE_DRINK_CATEGORIES.slice(0, 4)).toEqual([
      "beer",
      "alcohol-free",
      "soft-drink",
      "coffee",
    ]);
    for (const drinkCategory of ["soft-drink", "alcohol-free", "coffee"] as const) {
      const result = validateCommunityPrice({
        venueId: "venue-16pnwmm",
        drinkCategory,
        priceGbp: 3.2,
      });
      expect(result).toEqual({
        ok: true,
        value: {
          venueId: "venue-16pnwmm",
          drinkCategory,
          priceGbp: 3.2,
        },
      });
    }
  });
});

describe("price day stamps", () => {
  // Fixed instants so the assertion never depends on the wall clock. Both sit
  // mid-afternoon London time, well clear of a midnight boundary.
  const now = Date.parse("2026-07-25T14:00:00Z");

  it("names today and yesterday, then falls back to a dated label", () => {
    expect(formatPriceDay(now, now)).toBe("today");
    expect(formatPriceDay(now - 86_400_000, now)).toBe("yesterday");
    expect(formatPriceDay(Date.parse("2026-07-03T14:00:00Z"), now)).toBe("3 Jul");
  });

  it("names yesterday across both clock changes", () => {
    // 29 Mar 2026 is 23 hours long in London, 25 Oct 2026 is 25 hours long.
    const afterSpringForward = Date.parse("2026-03-29T23:20:00Z"); // 30 Mar 00:20 BST
    expect(formatPriceDay(Date.parse("2026-03-29T12:00:00Z"), afterSpringForward)).toBe("yesterday");
    const lateOnFallBack = Date.parse("2026-10-25T23:30:00Z"); // 25 Oct 23:30 GMT
    expect(formatPriceDay(Date.parse("2026-10-24T20:00:00Z"), lateOnFallBack)).toBe("yesterday");
    expect(formatPriceDay(Date.parse("2026-10-25T00:30:00Z"), lateOnFallBack)).toBe("today");
  });

  it("is honest-empty for a non-finite timestamp", () => {
    expect(formatPriceDay(Number.NaN, now)).toBe("");
  });
});

// The agreement window: when do two reports of the same drink at the same pub
// count as the SAME observation? Getting this wrong is expensive in both
// directions - too tight and nothing ever corroborates, so the community layer
// never reaches the map at all; too loose and two different drinks vouch for
// each other. The rule is "the wider of 50p and 10%", so both the pint case and
// the cocktail case land where a drinker would say they land.
describe("agreesWithinTolerance", () => {
  it("accepts the pint case the 10% rule alone would reject", () => {
    // 10% of £4.20 is 42p, so a percentage-only window would refuse two honest
    // reports of the same pub's pint. The 50p floor is what makes the feature
    // able to corroborate anything at typical London pint prices.
    expect(agreesWithinTolerance(4.2, 4.5)).toBe(true);
    expect(agreesWithinTolerance(4.2, 4.7)).toBe(true);
    expect(agreesWithinTolerance(4.2, 3.7)).toBe(true);
  });

  it("rejects a pint report that is plainly a different drink", () => {
    expect(agreesWithinTolerance(4.2, 4.75)).toBe(false);
    expect(agreesWithinTolerance(4.2, 6)).toBe(false);
    expect(agreesWithinTolerance(4.2, 3.65)).toBe(false);
  });

  it("widens with the price, so top-of-envelope drinks can still agree", () => {
    // 10% of £18 is £1.80 - the 50p floor would be absurdly strict here.
    expect(agreesWithinTolerance(18, 18.9)).toBe(true);
    expect(agreesWithinTolerance(18, 19.8)).toBe(true);
    expect(agreesWithinTolerance(18, 19.85)).toBe(false);
  });

  it("compares in whole pennies, so binary floating point can't refuse an exact edge", () => {
    // 4.7 - 4.2 is 0.5000000000000004 in IEEE 754; a naive `<= 0.5` fails this.
    expect(agreesWithinTolerance(4.2, 4.7)).toBe(true);
    expect(agreesWithinTolerance(1.1, 1.6)).toBe(true);
    expect(agreesWithinTolerance(29.9, 29.9)).toBe(true);
  });

  it("is honest-false for a non-finite figure rather than accepting it", () => {
    expect(agreesWithinTolerance(Number.NaN, 4.2)).toBe(false);
    expect(agreesWithinTolerance(4.2, Number.POSITIVE_INFINITY)).toBe(false);
  });
});

// The two map gates, as predicates. mergeCommunityPriceSignals enforces them;
// these pin the policy itself so a threshold change is a deliberate edit here.
describe("community price map gates", () => {
  const now = Date.parse("2026-07-26T20:00:00Z");

  it("needs a second independent submitter before a price is corroborated", () => {
    expect(COMMUNITY_PRICE_CORROBORATION_THRESHOLD).toBe(2);
    expect(isCorroborated({ corroborations: 1 })).toBe(false);
    expect(isCorroborated({ corroborations: 2 })).toBe(true);
    // An absent count is the cautious reading, never a free pass.
    expect(isCorroborated({})).toBe(false);
  });

  it("drives the map when corroborated, whatever its date", () => {
    expect(drivesMap({ corroborations: 2, submittedAt: now })).toBe(true);
    expect(drivesMap({ corroborations: 1, submittedAt: now })).toBe(false);
    expect(drivesMap({ corroborations: 9, submittedAt: now - 400 * 86_400_000 })).toBe(true);
    expect(drivesMap({ corroborations: 9, submittedAt: Number.NaN })).toBe(true);
  });
});

describe("mapCandidateOf", () => {
  const row: CommunityPrice = {
    venueId: "v1",
    drinkCategory: "beer",
    priceGbp: 9,
    submittedAt: 5_000,
    source: "community",
    corroborations: 1,
    mapCandidate: { priceGbp: 4.2, submittedAt: 3_000, corroborations: 2 },
  };

  it("resolves the candidate as a full price the map gates can read", () => {
    expect(mapCandidateOf(row)).toEqual({
      venueId: "v1",
      drinkCategory: "beer",
      priceGbp: 4.2,
      submittedAt: 3_000,
      source: "community",
      corroborations: 2,
    });
  });

  it("falls back to the row itself when no candidate was attached", () => {
    const bare = { ...row, mapCandidate: undefined };
    // Identity: the cautious fallback claims exactly the row's own trust.
    expect(mapCandidateOf(bare)).toBe(bare);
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

  it("paints old or undated corroborated prices but rejects future reports", () => {
    expect(paintsMap(beer({ corroborations: 1 }), null)).toBe(false);
    expect(paintsMap(beer({ submittedAt: now - 400 * 86_400_000 }), null)).toBe(true);
    expect(paintsMap(beer({ submittedAt: Number.NaN }), null)).toBe(true);
    expect(paintsMap(beer({ submittedAt: Number.NaN }), now)).toBe(false);
    expect(paintsMap(beer({ submittedAt: Date.now() + 86_400_000 }), null)).toBe(false);
  });

  it("claims the map for a lone account report only where it replaces an estimate", () => {
    const account = beer({ corroborations: 1, accountVerified: true });
    expect(paintsMap(account, null, true)).toBe(true);
    expect(paintsMap(account, null, false)).toBe(false);
    expect(paintsMap(beer({ corroborations: 1 }), null, true)).toBe(false);
  });
});

describe("communityReachNote", () => {
  it("adds no reach sentence for a map-lens drink on a curated pin", () => {
    for (const category of MAP_LENS_DRINK_CATEGORIES) {
      expect(communityReachNote(category, "paint")).toBe("");
    }
  });

  it("keeps page-only wording for submit-only non-lens categories", () => {
    for (const category of SUBMITTABLE_DRINK_CATEGORIES) {
      if (isMapLensDrinkCategory(category)) continue;
      expect(communityReachNote(category)).toMatch(/pub's page/i);
      expect(communityReachNote(category)).not.toMatch(/colours the map/i);
      expect(communityReachNote(category)).not.toMatch(/moves the map/i);
    }
  });

  it("promises a base pin its mark and never a map move", () => {
    // The person this recruits is logging the first price their town has ever
    // had. The mark is real, so promise it; the pin colour never comes, so a
    // "second drinker moves the map" here would be a promise we cannot keep.
    const note = communityReachNote("beer", "mark");
    expect(note).toMatch(/marks this pub's pin/i);
    expect(note).not.toMatch(/moves the map/i);
    expect(communityReachNote("beer", "page")).not.toMatch(/map/i);
    for (const category of SUBMITTABLE_DRINK_CATEGORIES) {
      if (category === "beer") continue;
      expect(communityReachNote(category, "mark")).not.toMatch(/moves the map/i);
      expect(communityReachNote(category, "mark")).not.toMatch(/colours the map/i);
      expect(communityReachNote(category, "mark")).toMatch(/pub's page/i);
    }
  });
});

describe("generated submitted prices", () => {
  it("keeps whole-pence prices unchanged across keypad formats", () => {
    fc.assert(fc.property(
      fc.integer({ min: COMMUNITY_PRICE_MIN_GBP * 100, max: COMMUNITY_PRICE_MAX_GBP * 100 }),
      fc.constantFrom("number", "decimal", "comma", "currency"),
      (pence, format) => {
        const decimal = (pence / 100).toFixed(2);
        const priceGbp = format === "number" ? pence / 100
          : format === "comma" ? decimal.replace(".", ",")
          : format === "currency" ? ` £${decimal} ` : decimal;
        expect(validateCommunityPrice({ venueId: "venue-16pnwmm", drinkCategory: "beer", priceGbp }))
          .toEqual({ ok: true, value: { venueId: "venue-16pnwmm", drinkCategory: "beer", priceGbp: pence / 100 } });
      },
    ), { seed: 20261203, numRuns: 1000 });
  });

  it("rejects nonnumeric JSON prices without coercing them into money", () => {
    fc.assert(fc.property(
      fc.oneof(fc.constant(null), fc.boolean(), fc.array(fc.jsonValue()), fc.dictionary(fc.string(), fc.jsonValue())),
      (priceGbp) => {
        expect(validateCommunityPrice({ venueId: "venue-16pnwmm", drinkCategory: "beer", priceGbp }).ok).toBe(false);
      },
    ), { seed: 20261203, numRuns: 1000 });
  });
});


it("ranks a price with an invalid or future date last, and never drops it", () => {
  const rows = [
    { drinkCategory: "beer" as const, priceGbp: 7, submittedAt: Number.NaN, actor: "a" },
    { drinkCategory: "beer" as const, priceGbp: 7, submittedAt: Date.now() + 86_400_000, actor: "b" },
  ];
  expect(bestCorroboratedRow(rows)).toMatchObject({ row: { priceGbp: 7 }, corroborations: 2 });
});

it("chooses the newest independently corroborated price over an older majority", () => {
  const rows = [5, 5, 5, 7, 7].map((priceGbp, index) => ({
    drinkCategory: "beer" as const, priceGbp, submittedAt: index + 1, actor: `person-${index}`,
  }));
  expect(bestCorroboratedRow(rows)?.row.priceGbp).toBe(7);
});


it("selects the latest corroborated price across a large history", () => {
  const rows = Array.from({ length: 20_000 }, (_, index) => ({
    drinkCategory: "beer" as const,
    priceGbp: index < 19_998 ? 5 : 7,
    submittedAt: index + 1,
    actor: `person-${index}`,
  }));
  expect(bestCorroboratedRow(rows)).toMatchObject({ row: { priceGbp: 7 }, corroborations: 2 });
});
