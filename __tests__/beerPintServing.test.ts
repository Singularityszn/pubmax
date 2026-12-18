import { expect, it } from "vitest";

import { listedBeerPintRow } from "@/lib/beerPintServing";

it("recognises White Rose Best Bitter while keeping wine and smaller servings out of pint comparisons", () => {
  const row = { category: "beer", standing: "listed", drinkLabel: "White Rose Best Bitter 4.2%", servingSize: "Pint" };
  expect(listedBeerPintRow(row)).toBe(true);
  expect(listedBeerPintRow({ ...row, servingSize: "Half pint" })).toBe(false);
  expect(listedBeerPintRow({ ...row, drinkLabel: "White Rose" })).toBe(false);
  expect(listedBeerPintRow({ ...row, drinkLabel: "Rosé wine" })).toBe(false);
});

it("recognises the Twisted Barrel pale ale without admitting juice or smaller pours", () => {
  const row = { category: "beer", drinkLabel: "Twisted Barrel Pixel Juice Pale", servingSize: "Pint" };
  expect(listedBeerPintRow(row)).toBe(true);
  expect(listedBeerPintRow({ ...row, servingSize: "1/2 Pint" })).toBe(false);
  expect(listedBeerPintRow({ ...row, category: "soft-drink" })).toBe(false);
  for (const drinkLabel of ["Apple Juice", "Pixel Juice", "Twisted Barrel Pixel Juice Pale 0.0%", "Twisted Barrel Pixel Juice Pale with orange juice"]) {
    expect(listedBeerPintRow({ ...row, drinkLabel })).toBe(false);
  }
});

it("counts a beer whose serving names only how it is poured as a pint, and keeps named measures out", () => {
  const row = { category: "beer", drinkLabel: "Tim Taylors", servingSize: "Draught" };
  for (const servingSize of ["Draught", "draft", "On tap", "Cask", "Keg", "House Cask", "Draught & Craft"]) {
    expect(listedBeerPintRow({ ...row, servingSize })).toBe(true);
  }
  for (const servingSize of ["Draught half", "Half pint draught", "2/3 Draught", "Schooner", "Draught 330ml", "Keg & Bottle", "33cl", "Can", "Fridge"]) {
    expect(listedBeerPintRow({ ...row, servingSize })).toBe(false);
  }
  expect(listedBeerPintRow({ ...row, drinkLabel: "Half of Tim Taylors" })).toBe(false);
  expect(listedBeerPintRow({ ...row, drinkLabel: "Inches cider" })).toBe(false);
});
