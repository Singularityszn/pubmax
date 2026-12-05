import { describe, expect, it } from "vitest";

import { cheapestOtherDrinkPrice, filtersForSearchView } from "@/lib/drinkLanes";
import type { CommunityPrice } from "@/lib/communityPrice";
import type { DrinkCategory } from "@/lib/drinks";
import { initialFilters } from "@/lib/venues";

function price(drinkCategory: DrinkCategory, priceGbp: number, submittedAt: number): CommunityPrice {
  return { venueId: "the-crown", drinkCategory, priceGbp, submittedAt, source: "community" };
}

describe("cheapestOtherDrinkPrice", () => {
  it("names the cheapest other priced drink, never the lane itself", () => {
    const row = cheapestOtherDrinkPrice(
      [price("wine", 8, 200), price("cocktail", 12, 100), price("gin", 7.5, 300)],
      "beer",
    );
    expect(row?.category).toBe("gin");
    expect(row?.price.priceGbp).toBe(7.5);
  });

  it("never falls back to a soft drink, a coffee or an alcohol-free drink", () => {
    const rows = [
      price("soft-drink", 2.5, 100),
      price("coffee", 3, 100),
      price("alcohol-free", 4, 100),
      price("wine", 9, 100),
    ];
    expect(cheapestOtherDrinkPrice(rows, "beer")?.category).toBe("wine");
    expect(cheapestOtherDrinkPrice(rows.slice(0, 3), "beer")).toBeNull();
  });

  it("answers nothing for a pub with no other priced drink", () => {
    expect(cheapestOtherDrinkPrice(undefined, "wine")).toBeNull();
    expect(cheapestOtherDrinkPrice([price("wine", 8, 100)], "wine")).toBeNull();
  });
});

describe("filtersForSearchView", () => {
  it("borrows the drink a search names and never writes it", () => {
    const stored = { ...initialFilters, drinkCategory: "cocktail" as const, requireCocktails: true, query: "wine soho" };
    expect(filtersForSearchView(stored)).toMatchObject({ drinkCategory: "wine", requireCocktails: false, query: "wine soho" });
    expect(stored.drinkCategory).toBe("cocktail");
  });

  it("gives the reader's own drink back once the drink word is gone", () => {
    const stored = { ...initialFilters, drinkCategory: "cocktail" as const, requireCocktails: true, query: "soho" };
    expect(filtersForSearchView(stored)).toBe(stored);
  });
});
