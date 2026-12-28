import { expect, it } from "vitest";

import { isBeerPintBundleRow, listedBeerPintRow } from "@/lib/beerPintServing";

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
  for (const drinkLabel of ["Somersby Apple", "Somersby Black"]) {
    expect(listedBeerPintRow({ ...row, servingSize: "Pint", drinkLabel })).toBe(false);
  }
});

it.each([
  "Robinsons Old Tom", "Twisted Barrel Festive Juice", "Bluntrock Heathen Juice",
  "Bluntrock Pagan Juice", "Vault City Year 4 - TDH Hard Lemonade",
  "Ossett Lab Rat: Fizzy Cherry Cola Bottle", "Crafty Devil Puns Brings Cans",
  "Vocation Hop, Skip & Juice", "Pilot Scotch Export Scottish Ale", "Camden Off Menu IPA",
  "Sauvignon Blonde", "Juice Rocket",
  "Brew York Juice Forsyth", "Titanic Plum Porter Grande Reserve Port Infused",
])("uses an explicit draught pint of %s in the pack and on shared cards", (drinkLabel) => {
  const row = { category: "beer", standing: "listed", drinkLabel, servingSize: "Pint", priceGbp: 5.5 };
  expect(listedBeerPintRow(row)).toBe(true);
  expect(isBeerPintBundleRow(row)).toBe(true);
  for (const servingSize of ["Half pint", "Can", "Bottle", "330ml", "2/3 pint", "Not stated"]) {
    expect(listedBeerPintRow({ ...row, servingSize })).toBe(false);
    expect(isBeerPintBundleRow({ ...row, servingSize })).toBe(false);
  }
  expect(listedBeerPintRow({ ...row, servingSize: undefined })).toBe(false);
  expect(listedBeerPintRow({ ...row, category: "gin" })).toBe(false);
  expect(listedBeerPintRow({ ...row, drinkLabel: drinkLabel + " 330ml bottle" })).toBe(false);
});

it("still rejects gin, soft drinks and packages with similar names", () => {
  for (const drinkLabel of [
    "Camden Off Menu IPA 0.0%", "Camden Off Menu IPA menu", "Old Tom", "Robinsons Old Tom Gin", "Orange Juice", "Port Infused Gin", "Twisted Barrel Festive Juice 0.0%",
    "Vocation Hop, Skip & Juice 0.0%", "Vocation Hop, Skip & Juice with gin",
    "Cherry Cola Bottle", "Crafty Devil 2 Cans", "Bluntrock Pagan Juice with gin",
    "Pilot Scotch Export Scottish Ale with whisky", "Pilot Scotch Export Scottish Ale 0.0%",
    "Sauvignon Blanc", "Sauvignon Blonde wine", "Juice Rocket 0.0%", "Juice Rocket with gin",
  ]) expect(listedBeerPintRow({ category: "beer", drinkLabel, servingSize: "Pint" })).toBe(false);
});
