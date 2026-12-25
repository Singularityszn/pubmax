import { describe, expect, it } from "vitest";

import {
  cleanContextDevRow,
  compactContextDevMarkdown,
  // @ts-expect-error - a plain-ESM harvest CLI module with no type sidecar.
} from "../scripts/harvest/uk-prices/context-dev-batch.mjs";

describe("Context.dev price batch cleanup", () => {
  it("compacts the blank line between every menu line", () => {
    expect(compactContextDevMarkdown("## White Wine\n\nPinot Grigio £5.00\n\nBottle £21.00"))
      .toBe("## White Wine\nPinot Grigio £5.00\nBottle £21.00");
  });

  it("repairs a drink filed under the wrong category", () => {
    expect(cleanContextDevRow({
      category: "beer",
      drinkLabel: "Bushmills American Oak Cask |",
      priceGbp: 7.3,
    })).toMatchObject({ category: "whisky", drinkLabel: "Bushmills American Oak Cask" });
    expect(cleanContextDevRow({
      category: "gin",
      drinkLabel: "Gin & Melon Sour |",
      priceGbp: 14.5,
    })).toMatchObject({ category: "cocktail", drinkLabel: "Gin & Melon Sour" });
  });

  it("drops boilerplate, food and ambiguous labels", () => {
    expect(cleanContextDevRow({ category: "wine", drinkLabel: "Contains: Sulphur Dioxide/Sulphites", priceGbp: 5.5 })).toBeNull();
    expect(cleanContextDevRow({ category: "coffee", drinkLabel: "Extra Shot of Espresso |", priceGbp: 1 })).toBeNull();
    expect(cleanContextDevRow({ category: "wine", drinkLabel: "Size: 500ml Bottles – Price:", priceGbp: 5.7 })).toBeNull();
    expect(cleanContextDevRow({ category: "beer", drinkLabel: "Garlic & parsley focaccia", priceGbp: 6.5 })).toBeNull();
  });
});
