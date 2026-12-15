import { expect, it } from "vitest";

import { listedBeerPintRow } from "@/lib/beerPintServing";

it("recognises White Rose Best Bitter while keeping wine and smaller servings out of pint comparisons", () => {
  const row = { category: "beer", standing: "listed", drinkLabel: "White Rose Best Bitter 4.2%", servingSize: "Pint" };
  expect(listedBeerPintRow(row)).toBe(true);
  expect(listedBeerPintRow({ ...row, servingSize: "Half pint" })).toBe(false);
  expect(listedBeerPintRow({ ...row, drinkLabel: "White Rose" })).toBe(false);
  expect(listedBeerPintRow({ ...row, drinkLabel: "Rosé wine" })).toBe(false);
});
