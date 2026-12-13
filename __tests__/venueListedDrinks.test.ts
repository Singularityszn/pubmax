import { describe, expect, it } from "vitest";

import type { Drink, DrinkCategory } from "@/lib/drinks";
import { venueListedDrinkRows } from "@/lib/venueListedDrinks";

function listed(name: string, category: DrinkCategory, priceGbp: number, servingSize: string | undefined, lane: Drink["provenance"]["lane"] = "drink-price-update"): Drink {
  return { id: `${name}-${servingSize}`, category, name, priceGbp, servingSize, provenance: { source: "Menu", licence: "Published menu price facts", observedAt: "2026-11-20", lane } };
}

const MENU = [
  listed("LUCKY SAINT", "alcohol-free", 6.7, "Pint"),
  listed("SHARP'S DOOM BAR", "beer", 6.3, "Pint"),
  listed("NICHOLSON'S PALE ALE", "beer", 6.5, "Pint"),
  listed("GUINNESS", "beer", 7.65, "Pint"),
  listed("MADRI", "beer", 7.7, "Pint"),
  listed("CAMDEN HELLS LAGER", "beer", 7.95, "Pint"),
  listed("CAMDEN HELLS LAGER", "beer", 4.1, "Half"),
  listed("HENRY WESTONS VINTAGE CIDER KEG", "other", 7.3, "Pint"),
  listed("PROSECCO", "wine", 7.3, "125ml"),
  listed("SMOOTH TALKER MERLOT", "wine", 7.45, "175ml"),
  listed("SMOOTH TALKER MERLOT", "wine", 10.35, "250ml"),
];

describe("venueListedDrinkRows", () => {
  it("prints the cheapest listed pint or glass for each map drink", () => {
    expect(venueListedDrinkRows(MENU).map((row) => [row.label, row.unit, row.priceGbp])).toEqual([
      ["Lager", "Pint", 7.7],
      // Doom Bar names no style, so it is not guessed to be an ale.
      ["Ale", "Pint", 6.5],
      ["Guinness", "Pint", 7.65],
      ["Cider", "Pint", 7.3],
      ["Wine", "175ml glass", 7.45],
    ]);
  });

  it("has no row for a drink the menu does not list, and never reads a seed or dataset row", () => {
    expect(venueListedDrinkRows([
      listed("GUINNESS", "beer", 7.65, "Pint"),
      listed("House Lager", "beer", 3.1, "Pint", "demo"),
      listed("Carling", "beer", 4.2, undefined, "dataset"),
    ])).toEqual([{ id: "guinness", label: "Guinness", unit: "Pint", priceGbp: 7.65, source: "Menu", observedAt: "2026-11-20" }]);
  });

  it("treats an unrecorded published beer serving as a pint", () => {
    expect(venueListedDrinkRows([listed("GUINNESS", "beer", 6.7, "unknown")])[0])
      .toMatchObject({ id: "guinness", unit: "Pint", priceGbp: 6.7 });
  });

  it("skips the drinks the sheet already prices", () => {
    expect(venueListedDrinkRows(MENU, ["lager", "wine"]).map((row) => row.id)).toEqual(["ale", "guinness", "cider"]);
  });
});
