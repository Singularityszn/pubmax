import { describe, expect, it, vi } from "vitest";

import { activeMapDrinkPick, applyMapDrinkPick, cheapestOtherDrinkPrice, filtersForPintBrand, filtersForUsualPint, filtersForSearchView, storedFiltersFromView } from "@/lib/drinkLanes";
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
});

describe("storedFiltersFromView", () => {
  const stored = { ...initialFilters, drinkCategory: "cocktail" as const, requireCocktails: true, query: "wine" };

  it.each([["Neck Oil", "neck-oil"], ["cheapest pint", ""]])("uses the prices for '%s' until the reader clears the search", (query, drinkBrand) => {
    const guinness = { ...filtersForMapDrinkChip(initialFilters, "guinness"), maxPrice: 7, requireCocktails: true };
    const searching = { ...guinness, query };
    const view = filtersForSearchView(searching, true);
    expect(view).toMatchObject({ drinkBrand, query, maxPrice: 7, requireCocktails: true });
    const cleared = storedFiltersFromView(searching, { ...view, query: "" }, true);
    expect(filtersForSearchView(cleared)).toEqual(guinness);
  });

  it("does not put an unpriced brand on the map when named pint prices are unavailable", () => {
    const view = filtersForSearchView({ ...initialFilters, query: "Neck Oil" }, false);
    expect(view).toMatchObject({ drinkCategory: "", drinkBrand: "", query: "Neck Oil" });
  });

  it("keeps the reader's own lane when a control writes back the lane a search borrowed", () => {
    const next = storedFiltersFromView(stored, { ...filtersForSearchView(stored), requireBeerGarden: true });
    expect(next).toMatchObject({ drinkCategory: "cocktail", requireCocktails: true, requireBeerGarden: true, query: "wine" });
    expect(filtersForSearchView({ ...next, query: "" })).toMatchObject({ drinkCategory: "cocktail", requireCocktails: true });
  });
});

describe("a saved usual on return", () => {
  it("leaves the chosen pint out of a style search and brings it back on clear", () => {
    const usual = filtersForPintBrand(initialFilters, "guinness");
    for (const query of ["cider", "lager", "ipa", "stout", "ale", "bitter"]) {
      expect(filtersForSearchView({ ...usual, query }, true).drinkBrand).toBe("");
    }
    expect(filtersForSearchView(usual, true).drinkBrand).toBe("guinness");
  });

  it("replaces a style with the chosen pint without losing the area or budget", () => {
    const lager = filtersForMapDrinkChip({ ...initialFilters, maxPrice: 6, query: "Soho" }, "lager");
    const guinness = filtersForPintBrand(lager, "guinness");
    expect(guinness).toMatchObject({ drinkBrand: "guinness", drinkSubtype: "", maxPrice: 6, query: "Soho" });
    expect(activeMapDrinkChip(guinness)).toBe("guinness");
    const inSoho = { ...guinness, query: "Guinness in Soho under £6.50" };
    const neckOil = filtersForPintBrand(inSoho, "neck-oil");
    expect(neckOil.query).toBe("Neck Oil in Soho under £6.50");
    expect(filtersForPintBrand(neckOil, "").query).toBe("pint in Soho under £6.50");
  });

  it("restores the usual after comparing beers but keeps a different drink, style, search or budget", () => {
    const saved = filtersForUsualPint(initialFilters, "stella-artois");
    expect(saved).toMatchObject({ drinkBrand: "stella-artois", drinkCategory: "beer" });
    for (const temporary of [filtersForMapDrinkChip(initialFilters, "guinness"), filtersForPintBrand(initialFilters, "")]) {
      expect(filtersForUsualPint(temporary, "stella-artois").drinkBrand).toBe("stella-artois");
      expect(filtersForUsualPint(temporary, null)).toBe(temporary);
    }
    for (const chosen of [
      filtersForMapDrinkChip(initialFilters, "cider"),
      applyMapDrinkPick(initialFilters, "wine"),
      { ...initialFilters, query: "cheapest pint" },
      { ...initialFilters, maxPrice: 5 },
    ]) {
      expect(filtersForUsualPint(chosen, "stella-artois")).toBe(chosen);
    }
    expect(filtersForUsualPint(initialFilters, "unknown")).toBe(initialFilters);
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

  it("resets Pints refinements without clearing the saved favourite pint", () => {
    const filters = { ...initialFilters, drinkBrand: "guinness", drinkSubtype: "beer-lager", topShelfOnly: true };
    const next = filtersForMapDrinkChip(filters, "pints");
    expect(next).toMatchObject({ drinkCategory: "", drinkBrand: "", drinkSubtype: "", topShelfOnly: false });

    let updated = filters;
    pickMapDrinkChip("pints", {
      experienceLens: "all",
      changeExperienceLens: vi.fn(),
      setFilters: (update) => { updated = update(filters); },
    });
    expect(updated).toMatchObject({ drinkBrand: "", drinkSubtype: "", topShelfOnly: false });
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
