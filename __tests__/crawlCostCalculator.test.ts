import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import {
  calculateCrawlCost,
  CRAWL_LIMITS,
  parsePriceToPence,
  parseWholeNumber,
} from "@/lib/crawlCostCalculator";

// Tactic 41 in docs/growth/BACKLINK_PLAYBOOK.md: a free tool earns links only
// while its answers hold, so it is tested on normal and on unusual inputs.

describe("calculateCrawlCost, normal inputs", () => {
  it("prices a four-person, five-pub crawl in whole pence", () => {
    const result = calculateCrawlCost({ people: 4, stops: 5, drinksPerStop: 1, pricePence: 585 });
    expect(result).toMatchObject({
      ok: true,
      drinksEach: 5,
      drinksTotal: 20,
      totalPence: 11_700,
      perPersonPence: 2_925,
      perStopPence: 2_340,
      roundPence: 2_340,
      roundsTotal: 5,
      rounds: { fewest: 1, buyingOneMore: 1, gapPence: 2_340 },
    });
  });
});

describe("calculateCrawlCost, unusual inputs", () => {
  it.each([
    ["people", { people: 0 }],
    ["people", { people: 41 }],
    ["people", { people: 2.5 }],
    ["stops", { stops: Number.NaN }],
    ["drinksPerStop", { drinksPerStop: -1 }],
    ["pricePence", { pricePence: 49 }],
    ["pricePence", { pricePence: Number.POSITIVE_INFINITY }],
  ] as const)("refuses a bad %s and names the field", (field, patch) => {
    const result = calculateCrawlCost({ people: 4, stops: 4, drinksPerStop: 1, pricePence: 600, ...patch });
    expect(result).toMatchObject({ ok: false, field });
    expect(result.ok ? "" : result.message).toMatch(/\.$/);
  });
});

describe("parsing what a reader types", () => {
  it.each([
    ["5.85", 585],
    ["£5.85", 585],
    [" £ 6 ", 600],
    ["6.5", 650],
    ["0.50", 50],
  ])("reads %j as %i pence", (raw, pence) => {
    expect(parsePriceToPence(raw)).toBe(pence);
  });

  it.each(["", "abc", "5.855", "-5", "5,85", "1e3", "£", "1000"])("refuses %j", (raw) => {
    expect(parsePriceToPence(raw)).toBeNaN();
  });

  it("reads whole numbers and refuses the rest", () => {
    expect(parseWholeNumber("12")).toBe(12);
    expect(parseWholeNumber(" 4 ")).toBe(4);
    expect(parseWholeNumber("4.5")).toBeNaN();
    expect(parseWholeNumber("")).toBeNaN();
    expect(parseWholeNumber("-2")).toBeNaN();
  });
});

describe("generated crawl costs", () => {
  it("conserves the bill across people, stops and unequal rounds", async () => {
    await fc.assert(fc.property(fc.record({
      people: fc.integer(CRAWL_LIMITS.people),
      stops: fc.integer(CRAWL_LIMITS.stops),
      drinksPerStop: fc.integer(CRAWL_LIMITS.drinksPerStop),
      pricePence: fc.integer(CRAWL_LIMITS.pricePence),
    }), (input) => {
      const result = calculateCrawlCost(input);
      if (!result.ok) throw new Error(result.message);
      expect(result.totalPence).toBe(result.perPersonPence * input.people);
      expect(result.totalPence).toBe(result.perStopPence * input.stops);
      const roundsBought = Array.from({ length: input.people }, (_, index) =>
        result.rounds.fewest + Number(index < result.rounds.buyingOneMore));
      expect(roundsBought.reduce((sum, rounds) => sum + rounds * result.roundPence, 0))
        .toBe(result.totalPence);
      expect((Math.max(...roundsBought) - Math.min(...roundsBought)) * result.roundPence)
        .toBe(result.rounds.gapPence);
    }), { seed: 20261203, numRuns: 1000 });
  });
});
