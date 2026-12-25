import { readFileSync } from "node:fs";

import { describe, expect, it, vi } from "vitest";

import { readVenueDrinkPricesJudged } from "@/lib/harvest/ukPriceJudgment.server";

vi.mock("@/lib/harvest/ukPriceJudgment.server.ts", () => ({
  readVenueDrinkPricesJudged: vi.fn(),
}));

const drinksList = `
<html><body>
  <p>Madri pint &pound;6.20</p>
  <p>Guinness pint &pound;6.40</p>
  <p>Neck Oil pint &pound;6.80</p>
  <p>House red wine 175ml &pound;7.50</p>
</body></html>`;

describe("harvest price reader without TYPESAFE_API_KEY", () => {
  it("publishes only the fixture's admitted cocktail names when split prices make the menu eligible", async () => {
    vi.stubEnv("TYPESAFE_API_KEY", "");
    try {
      const { extractVenueDrinkPricesForHarvest } = await import(
        "../scripts/harvest/uk-prices/readPrices.mjs"
      );
      const menu = readFileSync("__tests__/fixtures/menus/coach-and-horses-greenwich.md", "utf8");
      const { drinks } = await extractVenueDrinkPricesForHarvest(menu, {
        pubName: "The Coach and Horses",
        pageUrl: "https://example.com/drinks",
      });

      expect(drinks).toEqual([
        { drinkName: "Aperol Spritz", category: "cocktail", priceGbp: 11 },
        { drinkName: "Campari Spritz", category: "cocktail", priceGbp: 10 },
        { drinkName: "Cosmopolitan", category: "cocktail", priceGbp: 10.5 },
        { drinkName: "Negroni", category: "cocktail", priceGbp: 11 },
        { drinkName: "Old Fashioned", category: "cocktail", priceGbp: 10 },
        { drinkName: "Bloody Mary", category: "cocktail", priceGbp: 9.75 },
        { drinkName: "Margarita", category: "cocktail", priceGbp: 12.5 },
        { drinkName: "Espresso Martini", category: "cocktail", priceGbp: 11.5 },
        { drinkName: "Strawberry Negroni", category: "cocktail", priceGbp: 9.5 },
      ]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("harvest price reader with TYPESAFE_API_KEY", () => {
  it("surfaces judgment failures instead of silently switching extraction rules", async () => {
    vi.stubEnv("TYPESAFE_API_KEY", "test-key");
    vi.mocked(readVenueDrinkPricesJudged).mockRejectedValueOnce(
      new Error("TypeSafe judgment unavailable"),
    );
    try {
      const { readVenueDrinkPricesForHarvest } = await import(
        "../scripts/harvest/uk-prices/readPrices.mjs"
      );
      await expect(
        readVenueDrinkPricesForHarvest(drinksList, {
          pubName: "The Crown",
          pageUrl: "https://thecrown.co.uk/drinks",
        }),
      ).rejects.toThrow("TypeSafe judgment unavailable");
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
