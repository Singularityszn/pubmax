import { describe, expect, it } from "vitest";

import type { ConciergeVenue } from "@/lib/concierge/rank";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import type { NightContext } from "@/lib/nightPlanning";
import {
  scoreVenueForPlan,
} from "@/lib/planGenerationRanking";

function venue(canonical: boolean, id?: string): ConciergeVenue {
  return {
    id: id ?? (canonical ? "canonical" : "non-canonical"),
    name: canonical ? "Canonical venue" : "Non-canonical venue",
    area: "Camden",
    lat: 51.54,
    lng: -0.14,
    cheapestPrice: null,
    amenities: {
      beerGarden: false,
      cocktails: false,
      food: false,
      liveSports: false,
      liveMusic: false,
    },
    nearWater: false,
    hasStory: false,
    canonical,
  };
}

const AFTER_WORK_GROUP: NightContext = {
  nightArea: "camden",
  daypart: "after_work",
  partyType: "friends",
  groupSize: 8,
  budget: "standard",
  budgetLimitPence: null,
  zeroProof: false,
  wetherspoonsPreferred: false,
  atmosphere: [],
  foodNeeds: [],
  accessibility: [],
  transportConstraints: [],
};

describe("Plan generation ranking evidence", () => {
  // £9 at 0.10 km versus £7 at 0.22 km. Daytime distance weight leaves the
  // cheaper glass ahead. After 23:00 the weight is three, so the nearer glass
  // leads. A price weight of 24 would keep the cheaper glass ahead at night.

  it("ranks cheap wine by trusted wine prices rather than pint prices", () => {
    const cheapPint = venue(true, "cheap-pint");
    cheapPint.cheapestPrice = 4;
    const cheapWine = venue(false, "cheap-wine");
    cheapWine.cheapestPrice = 6;
    const winePrices: ReadonlyMap<string, MapLensPrice> = new Map([
      [cheapPint.id, { venueId: cheapPint.id, category: "wine", categoryLabel: "Wine", priceGbp: 9, source: "community" }],
      [cheapWine.id, { venueId: cheapWine.id, category: "wine", categoryLabel: "Wine", priceGbp: 7, source: "community" }],
    ]);
    const context = { ...AFTER_WORK_GROUP, budget: "value" as const, drinkCategory: "wine" as const };

    const pintResult = scoreVenueForPlan(cheapPint, context, 0.5, [], [], null, undefined, undefined, winePrices);
    const wineResult = scoreVenueForPlan(cheapWine, context, 0.5, [], [], null, undefined, undefined, winePrices);

    expect(wineResult.score).toBeGreaterThan(pintResult.score);
    expect(wineResult.reasons).toContain("corroborated community wine price £7.00");
    expect(wineResult.reasons.join(" ")).not.toMatch(/pints from/i);
  });

  it("prefers matching Soft drinks evidence over only Alcohol-free evidence for a value Soft drinks request", () => {
    const alcoholFreeOnly = venue(true, "alcohol-free-only");
    const softDrink = venue(false, "soft-drink");
    const naPrices: ReadonlyMap<string, MapLensPrice> = new Map([
      [alcoholFreeOnly.id, { venueId: alcoholFreeOnly.id, category: "alcohol-free", categoryLabel: "Alcohol-free", priceGbp: 1, source: "community" }],
      [softDrink.id, { venueId: softDrink.id, category: "soft-drink", categoryLabel: "Soft drinks", priceGbp: 3, source: "community" }],
    ]);
    const softPrices: ReadonlyMap<string, MapLensPrice> = new Map([
      [softDrink.id, naPrices.get(softDrink.id)!],
    ]);
    const context = { ...AFTER_WORK_GROUP, budget: "value" as const, zeroProof: true, drinkCategory: "soft-drink" as const };

    const wrong = scoreVenueForPlan(alcoholFreeOnly, context, 0.1, [], [], null, naPrices, undefined, softPrices);
    const matching = scoreVenueForPlan(softDrink, context, 0.22, [], [], null, naPrices, undefined, softPrices);

    expect(matching.score).toBeGreaterThan(wrong.score);
    expect(matching.reasons).toContain("corroborated community soft drinks price £3.00");
    expect(matching.reasons.filter((reason) => /soft drinks price/i.test(reason))).toHaveLength(1);
    expect(wrong.reasons.join(" ")).not.toMatch(/corroborated|pints from/i);
    expect(matching.reasons.join(" ")).not.toMatch(/alcohol-free price|pints from/i);
  });

  it.each(["beer", "wine", "gin", "whisky", "vodka", "rum", "cocktail"] as const)(
    "keeps %s price authority suppressed under zero-proof",
    (category) => {
      const pub = venue(true);
      const naPrices: ReadonlyMap<string, MapLensPrice> = new Map([
        [pub.id, { venueId: pub.id, category: "alcohol-free", categoryLabel: "Alcohol-free", priceGbp: 8, source: "community" }],
      ]);
      const alcoholicPrices: ReadonlyMap<string, MapLensPrice> = new Map([
        [pub.id, { venueId: pub.id, category, categoryLabel: category, priceGbp: 0.1, source: "community" }],
      ]);
      const context = { ...AFTER_WORK_GROUP, budget: "value" as const, zeroProof: true, drinkCategory: category };

      expect(scoreVenueForPlan(pub, context, 0, [], [], null, naPrices, undefined, alcoholicPrices)).toEqual({
        score: 4,
        reasons: ["corroborated alcohol-free price from £8.00"],
      });
    },
  );

  it.each(["cocktail", "whisky", "gin", "vodka", "rum"] as const)(
    "uses trusted %s prices without falling back to a cheap pint",
    (category) => {
      const priced = venue(true, "priced");
      priced.cheapestPrice = 6;
      const missing = venue(false, "missing");
      missing.cheapestPrice = 3;
      const prices: ReadonlyMap<string, MapLensPrice> = new Map([
        [priced.id, { venueId: priced.id, category, categoryLabel: category, priceGbp: 12, source: "community" }],
      ]);
      const context = { ...AFTER_WORK_GROUP, budget: "value" as const, drinkCategory: category };

      const pricedResult = scoreVenueForPlan(priced, context, 0.5, [], [], null, undefined, undefined, prices);
      const missingResult = scoreVenueForPlan(missing, context, 0.5, [], [], null, undefined, undefined, prices);

      expect(pricedResult.score).toBeGreaterThan(missingResult.score);
      expect(pricedResult.reasons.join(" ")).toContain(`corroborated community ${category === "cocktail" ? "cocktails" : category} price £12.00`);
      expect(missingResult.reasons.join(" ")).not.toMatch(/pints|£/i);
    },
  );

  // "Quiet pints in Clapham for 4": the nearest venues held no pint price, so
  // they outranked priced pubs a few hundred metres further on (#3272).
  it("ranks a pub with a recorded pint above a nearer pub with none on a pints ask", () => {
    const priced = {
      ...venue(true, "priced-pub"),
      cheapestPrice: 5.5,
      priceSource: "Pint Prices",
      priceObservedAt: "2026-11-09",
    };
    const unpriced = venue(true, "unpriced-pub");
    const bottled = { ...priced, id: "bottled-only", cheapestPrice: 8, cheapestPint: "BOTTLED BEER" };
    const pints = { ...AFTER_WORK_GROUP, daypart: "evening" as const, drinkCategory: "beer" as const, atmosphere: ["quiet" as const] };

    const pricedScore = scoreVenueForPlan(priced, pints, 0.45, [], [], null);
    const unpricedScore = scoreVenueForPlan(unpriced, pints, 0.04, [], [], null);
    const bottledScore = scoreVenueForPlan(bottled, pints, 0.04, [], [], null);

    expect(pricedScore.score).toBeGreaterThan(unpricedScore.score);
    expect(pricedScore.score).toBeGreaterThan(bottledScore.score);
    expect(pricedScore.reasons).toContain("pints from £5.50");
    expect(bottledScore.reasons.join(" ")).not.toMatch(/£/);
  });
});
