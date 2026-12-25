import { describe, expect, it } from "vitest";

import {
  applyFoodPriceUpdatesToMenu,
  parseFoodPriceUpdates,
  type FoodPriceUpdate,
} from "@/lib/foodPriceUpdates";

const OBSERVED_AT = "2026-10-13T06:51:38.364Z";
const NOW = Date.parse("2026-10-14T06:51:38.364Z");
const SOURCE = {
  label: "The Eagle - official published menu",
  url: "https://www.theeaglew12.co.uk/food-drink",
  licence: "First-party facts, with the observation date and link",
};

function row(): FoodPriceUpdate {
  return {
    venueKey: "the-eagle-test",
    itemName: "Mango sorbet (2 scoops)",
    category: "desserts",
    priceGbp: 3.5,
    source: SOURCE,
    observedAt: OBSERVED_AT,
  };
}

describe("publisher calorie facts", () => {
  it("does not map calorie facts from another venue into this menu", () => {
    const other = parseFoodPriceUpdates([
      { ...row(), venueKey: "another-venue", caloriesKcal: 52 },
    ], NOW);
    expect(applyFoodPriceUpdatesToMenu("the-eagle-test", [], other)).toEqual([]);
  });

  it("does not accept a calorie-bearing row without a valid source and date", () => {
    expect(parseFoodPriceUpdates([
      { ...row(), caloriesKcal: 52, observedAt: "not-a-date" },
      { ...row(), caloriesKcal: 52, source: { ...SOURCE, url: "not-a-source" } },
    ], NOW)).toEqual([]);
  });
});
