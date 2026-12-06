import { describe, expect, it } from "vitest";

import { cheapestOtherDrinkPrice, filtersForSearchView, storedFiltersFromView } from "@/lib/drinkLanes";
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

describe("storedFiltersFromView", () => {
  const stored = { ...initialFilters, drinkCategory: "cocktail" as const, requireCocktails: true, query: "wine" };

  it("keeps the reader's own lane when a control writes back the lane a search borrowed", () => {
    const next = storedFiltersFromView(stored, { ...filtersForSearchView(stored), requireBeerGarden: true });
    expect(next).toMatchObject({ drinkCategory: "cocktail", requireCocktails: true, requireBeerGarden: true, query: "wine" });
    expect(filtersForSearchView({ ...next, query: "" })).toMatchObject({ drinkCategory: "cocktail", requireCocktails: true });
  });

  it("keeps a lane the control picked itself and drops the drink word that would hide it", () => {
    const view = filtersForSearchView(stored);
    const next = storedFiltersFromView(stored, { ...view, drinkCategory: "rum", requireCocktails: false });
    expect(next).toMatchObject({ drinkCategory: "rum", requireCocktails: false, query: "" });
  });

  it("passes a write straight through when no search borrows a lane", () => {
    const own = { ...stored, query: "soho" };
    const write = { ...own, requireBeerGarden: true };
    expect(storedFiltersFromView(own, write)).toBe(write);
  });
});
