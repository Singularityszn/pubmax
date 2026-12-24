import { describe, expect, it, vi } from "vitest";

import { activeMapDrinkPick, applyDrinkLane, applyMapDrinkPick, cheapestOtherDrinkPrice, filtersForPintBrand, filtersForSearchView, storedFiltersFromView } from "@/lib/drinkLanes";
import { seedCrawlState } from "@/lib/crawlSeed";
import { decodeCrawl, encodeCrawl } from "@/lib/crawlUrl";
import type { CommunityPrice } from "@/lib/communityPrice";
import type { DrinkCategory } from "@/lib/drinks";
import { initialFilters } from "@/lib/venues";
import { activeMapDrinkChip, filtersForMapDrinkChip, MAP_DRINK_CHIPS, pickMapDrinkChip } from "@/lib/mapDrinkChips";

function price(drinkCategory: DrinkCategory, priceGbp: number, submittedAt: number): CommunityPrice {
  return { venueId: "the-crown", drinkCategory, priceGbp, submittedAt, source: "community" };
}

describe("cheapestOtherDrinkPrice", () => {
  it("names the cheapest other priced drink, never the lane itself", () => {
    const row = cheapestOtherDrinkPrice(
      [price("wine", 8, 200), price("cocktail", 12, 100), price("gin", 7.5, 300)],
      "beer",
      null,
    );
    expect(row).toMatchObject({ category: "gin", priceGbp: 7.5 });
  });

  it("gives the pint of the pin, never a newer report that the map does not paint", () => {
    const rows = [price("beer", 3, 300)];
    expect(cheapestOtherDrinkPrice(rows, "wine", 4)).toMatchObject({ category: "beer", priceGbp: 4 });
    expect(cheapestOtherDrinkPrice(rows, "wine", null)).toBeNull();
  });

  it("never falls back to a soft drink, a coffee or an alcohol-free drink", () => {
    const rows = [
      price("soft-drink", 2.5, 100),
      price("coffee", 3, 100),
      price("alcohol-free", 4, 100),
      price("wine", 9, 100),
    ];
    expect(cheapestOtherDrinkPrice(rows, "beer", null)?.category).toBe("wine");
    expect(cheapestOtherDrinkPrice(rows.slice(0, 3), "beer", null)).toBeNull();
  });

  it("answers nothing for a pub with no other priced drink", () => {
    expect(cheapestOtherDrinkPrice(undefined, "wine", null)).toBeNull();
    expect(cheapestOtherDrinkPrice([price("wine", 8, 100)], "wine", null)).toBeNull();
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

describe("filtersForPintBrand", () => {
  it("leaves the drink the map or the search was on and keeps the rest of the search", () => {
    const cocktails = { ...applyDrinkLane(initialFilters, "cocktail"), topShelfOnly: true, query: "wine soho" };
    const next = filtersForPintBrand(cocktails, "peroni");
    expect(next).toEqual({ ...initialFilters, drinkCategory: "beer", drinkBrand: "peroni", query: "soho" });
    expect(filtersForSearchView(next)).toBe(next);
  });
});

describe("the phone map's drink chips", () => {
  it("puts the map under each chip's own filter and reads it back", () => {
    for (const { id } of MAP_DRINK_CHIPS) {
      const next = filtersForMapDrinkChip(initialFilters, id);
      expect(activeMapDrinkChip(next)).toBe(id);
    }
    expect(filtersForMapDrinkChip(initialFilters, "lager")).toMatchObject({ drinkCategory: "beer", drinkSubtype: "beer-lager", drinkBrand: "" });
    expect(filtersForMapDrinkChip(initialFilters, "guinness")).toMatchObject({ drinkCategory: "beer", drinkSubtype: "", drinkBrand: "guinness" });
    expect(filtersForMapDrinkChip(initialFilters, "wine")).toMatchObject({ drinkCategory: "wine", drinkSubtype: "", drinkBrand: "" });
  });

  it("swaps one chip for another and a second tap returns to the resting pint lane", () => {
    const ale = filtersForMapDrinkChip(filtersForMapDrinkChip(initialFilters, "guinness"), "ale");
    expect(ale).toMatchObject({ drinkSubtype: "beer-ale", drinkBrand: "" });
    const resting = filtersForMapDrinkChip(ale, "ale");
    expect(resting).toMatchObject({ drinkCategory: "", drinkSubtype: "", drinkBrand: "" });
    expect(activeMapDrinkChip(resting)).toBeNull();
  });

  it("lights no chip for a drink the chips do not name", () => {
    expect(activeMapDrinkChip(initialFilters)).toBeNull();
    expect(activeMapDrinkChip({ ...initialFilters, drinkCategory: "gin" })).toBeNull();
    expect(activeMapDrinkChip({ ...initialFilters, drinkCategory: "beer", drinkSubtype: "beer-lager", drinkBrand: "guinness" })).toBeNull();
  });

  it("resets Pints refinements without clearing the saved favourite pint", () => {
    const filters = { ...initialFilters, drinkBrand: "guinness", drinkSubtype: "beer-lager", topShelfOnly: true };
    const next = filtersForMapDrinkChip(filters, "pints");
    expect(next).toMatchObject({ drinkCategory: "", drinkBrand: "", drinkSubtype: "", topShelfOnly: false });

    let updated = filters;
    const changeFavoritePint = vi.fn();
    pickMapDrinkChip("pints", {
      experienceLens: "all",
      changeExperienceLens: vi.fn(),
      changeFavoritePint,
      setFilters: (update) => { updated = update(filters); },
    });
    expect(updated).toMatchObject({ drinkBrand: "", drinkSubtype: "", topShelfOnly: false });
    expect(changeFavoritePint).not.toHaveBeenCalled();
  });
});

describe("the tea pick", () => {
  it("is the soft-drink lane under the tea refinement, survives a link, and leaves cleanly", () => {
    const tea = applyMapDrinkPick(initialFilters, "tea");
    expect(tea).toMatchObject({ drinkCategory: "soft-drink", drinkSubtype: "soft-drink-tea" });
    expect(activeMapDrinkPick(tea)).toBe("tea");
    expect(applyMapDrinkPick(tea, "tea")).toBe(tea);
    const link = encodeCrawl({ ...seedCrawlState(""), filters: tea });
    expect(link).toBe("drink=soft-drink&sub=soft-drink-tea");
    const linked = decodeCrawl(new URLSearchParams(link)).filters;
    expect(linked).toMatchObject({ drinkCategory: "soft-drink", drinkSubtype: "soft-drink-tea" });
    const plain = decodeCrawl(new URLSearchParams("drink=tea&sel=venue-cbqtvi&max=5"));
    expect(plain).toMatchObject({ selectedVenueId: "venue-cbqtvi", filters: { drinkCategory: "soft-drink", drinkSubtype: "soft-drink-tea", maxPrice: 5 } });
    expect(decodeCrawl(new URLSearchParams("drink=tea&sub=soft-drink-still-water")).filters).toMatchObject({ drinkSubtype: "soft-drink-still-water" });
    expect(applyMapDrinkPick(tea, "soft-drink")).toMatchObject({ drinkCategory: "soft-drink", drinkSubtype: "" });
    expect(applyMapDrinkPick(tea, "coffee")).toMatchObject({ drinkCategory: "coffee", drinkSubtype: "" });
  });
});
