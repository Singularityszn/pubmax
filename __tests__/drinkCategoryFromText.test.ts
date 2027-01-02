import { describe, expect, it } from "vitest";

import { drinkCategoriesInText, drinkCategoryFromText } from "@/lib/drinkCategoryFromText";

describe("drinkCategoryFromText", () => {

  it("classifies beer/pint labels", () => {
    expect(drinkCategoryFromText("cheap pints in Soho")).toBe("beer");
    expect(drinkCategoryFromText("Guinness")).toBe("beer");
    expect(drinkCategoryFromText("A cheeky pint")).toBe("beer");
    expect(drinkCategoryFromText("Neck Oil IPA")).toBe("beer");
    expect(drinkCategoryFromText("House lager")).toBe("beer");
    expect(drinkCategoryFromText("Rekorderlig cider")).toBe("beer");
    for (const name of ["White Rat", "Delirium Red", "Titanic White Star", "Pilot Peach Melba Sour"]) {
      expect(drinkCategoryFromText(name)).toBe("beer");
      expect([...drinkCategoriesInText(name)]).toEqual(["beer"]);
    }
  });

  it("prefers the more specific family over the broad beer net", () => {
    expect(drinkCategoryFromText("Red wine")).toBe("wine");
    expect(drinkCategoryFromText("Whisky sour")).toBe("whisky");
    expect(drinkCategoryFromText("House red")).toBe("wine");
    expect(drinkCategoryFromText("Amaretto sour")).toBe("cocktail");
    // Soft-drink keywords beat the beer net so ginger beer is not a pint.
    expect(drinkCategoryFromText("Ginger beer")).toBe("soft-drink");
  });

  it("classifies alcohol-free, soft drink, and coffee daytime lanes", () => {
    expect(drinkCategoryFromText("Heineken 0.0")).toBe("alcohol-free");
    expect(drinkCategoryFromText("Peroni 0,0%")).toBe("alcohol-free");
    expect(drinkCategoryFromText("Guinness 0\u20190")).toBe("alcohol-free");
    expect(drinkCategoryFromText("Alcohol-free pint")).toBe("alcohol-free");
    expect(drinkCategoryFromText("Coke")).toBe("soft-drink");
    expect(drinkCategoryFromText("Coke Zero")).toBe("soft-drink");
    expect(drinkCategoryFromText("Diet Coke")).toBe("soft-drink");
    expect(drinkCategoryFromText("Still water")).toBe("soft-drink");
    expect(drinkCategoryFromText("Lime and lemonade")).toBe("soft-drink");
    expect(drinkCategoryFromText("Flat white")).toBe("coffee");
    expect(drinkCategoryFromText("Matcha")).toBe("coffee");
    expect(drinkCategoryFromText("Americano")).toBe("coffee");
    // Espresso martini stays a spirit/cocktail lane, not coffee.
    expect(drinkCategoryFromText("Espresso martini")).toBe("vodka");
  });
});
