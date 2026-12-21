import { expect, it } from "vitest";

import { venueDisplayMenuUpdates } from "@/lib/venuePriceUpdates";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";

function coffee(drinkLabel: string, servingSize?: string): UkPriceBundleRow {
  return {
    venueId: "coffee-fixture", category: "coffee", drinkLabel, name: "Coffee fixture",
    priceGbp: 3.5, servingSize, lane: "site-harvest", standing: "listed",
    sourceUrl: "https://example.org/drinks", publisher: "example.org",
    observedAt: "2026-11-01T12:30:00Z", basis: null, sampleSize: null,
  };
}

it("keeps Cafeteria only on the Rose and Crown coffee menu that prints it", () => {
  const brew = {
    ...coffee("Cafeteria", "Not stated"), venueId: "venue-uk-n956476073", priceGbp: 3.75,
    publisher: "menus.the-roseandcrown.co.uk",
    sourceUrl: "https://menus.the-roseandcrown.co.uk/menu/dessert-menu/",
  };
  expect(venueDisplayMenuUpdates([brew])).toMatchObject([{ drinkName: "Cafeteria", priceGbp: 3.75 }]);
  expect(venueDisplayMenuUpdates([{ ...brew, venueId: "different-pub" }])).toEqual([]);
  expect(venueDisplayMenuUpdates([{ ...brew, sourceUrl: brew.sourceUrl + "food" }])).toEqual([]);
  expect(venueDisplayMenuUpdates([{ ...brew, drinkLabel: "Cafeteria with rum" }])).toEqual([]);
});

it.each([
  "Ice Coffee", "Dry or Long Macchiato",
  "Black Coffee (Regular)", "Black Coffee (Decaf)", "White Coffee (Regular)", "White Coffee (Decaf)",
  "Cafetière Coffee", "Caramel Iced Coffee", "Americano with Milk",
  "Iced Oat Vanilla Latte", "Tiramisu Iced Coffee (V)", "Vanilla Iced Latte (V)", "Iced Biscoff® Latte (V)",
  "Jimmy's Iced Coffee Original 275ml", "Jimmy's Iced Coffee Caramel 275ml",
  "Decaffeinated coffee", "Café Mocha (No cream)", "Cappucino",
  "Americano with pouring cream", "Flat Black", "Black Tonic", "Ristretto", "Iced Black", "Iced White", "Mocca",
  "White Coffee", "WHITE COFFEE", "Salted Caramel Iced Latte", "Espresso Single", "Espresso Double", "Three Peaks Blend Cafetière",
  "Coffee Latte", "Caffè Latte", "Cup of Coffee", "Capuccino", "Decaffinated Coffee", "Cafetière",
  "Turkish Coffee", "Pumpkin Spice Latte", "Americano Coffee", "Floater Coffee", "Espresso Macchiato", "Black/Americano Coffee", "Americano w/Milk",
])("retains the printed name and price for %s", (name) => {
  expect(venueDisplayMenuUpdates([coffee(name)])).toMatchObject([
    { drinkName: name, priceGbp: 3.5, category: "coffee" },
  ]);
});

it("keeps the Anchor's two Americano measures distinct", () => {
  const rows = [coffee("Americano w/Milk", "Medium"), { ...coffee("Americano w/Milk", "Large"), priceGbp: 4.4 }];
  expect(venueDisplayMenuUpdates(rows)).toMatchObject([
    { servingSize: "Medium", priceGbp: 3.5 }, { servingSize: "Large", priceGbp: 4.4 },
  ]);
});

it.each(["White Coffee Liqueur", "Espresso Martini", "Turkish Coffee Liqueur", "Irish Coffee", "Baileys Calypso Coffee",
  "Iced Oat Vanilla Latte with rum", "Tiramisu Iced Coffee Liqueur", "Iced Biscoff® Latte Martini",
  "Jimmy's Iced Coffee Original 275ml with vodka",
  "Americano with Milk and rum", "Americano with Milk Liqueur",
  "White Coffee (Decaf) with gin", "Black Coffee (Regular) and cake", "Caramel Iced Coffee Liqueur", "Cafetière Coffee with whisky",
  "Caffè Latte with rum", "Caffè Latte Liqueur", "Ice Coffee with brandy", "Dry or Long Macchiato Liqueur",
  "Flat Black Russian", "Iced White Russian", "Mocca Liqueur", "Ristretto Martini", "Gin and Black Tonic",
  "Decaffeinated coffee liqueur", "Café Mocha (No cream) with rum",
  "Liqueur Floater Coffee", "Floater Coffee with rum", "Americano Coffee with whisky",
  "Pumpkin Spice Latte with rum", "Vault City Boo-Berry Pumpkin Spice Latte",
  "Large latte with whisky", "Black/Americano Coffee with brandy", "Coffee and cake", "Caramel latte syrup",
])("keeps mixed or alcoholic %s out of plain coffee listings", (label) => {
  expect(venueDisplayMenuUpdates([coffee(label)])).toEqual([]);
});

it("shows the named No-Jito mocktail without treating a Mojito or a rum variant as alcohol-free", () => {
  const mocktail = { ...coffee("No-Jito"), category: "alcohol-free", priceGbp: 4 };
  const rows = [mocktail, { ...mocktail, drinkLabel: "Mojito" }, { ...mocktail, drinkLabel: "No-Jito with rum" }];
  expect(venueDisplayMenuUpdates(rows)).toMatchObject([
    { drinkName: "No-Jito", priceGbp: 4, category: "alcohol-free" },
  ]);
});

it("shows Element's named alcohol-free drinks without including cocktails made with spirits", () => {
  const drinks = ["Nozeco", "Marg-No-Rita", "Margarita", "Nozeco with gin", "Marg-No-Rita with tequila", "Prosecco"]
    .map((label) => ({ ...coffee(label), category: "alcohol-free" }));
  expect(venueDisplayMenuUpdates(drinks).map((drink) => drink.drinkName)).toEqual(["Nozeco", "Marg-No-Rita"]);
});

it("retains the named Clean Co spirit from the Four Winds no-alcohol section", () => {
  const names = ["Clean Co Clean T Tequila", "Tequila", "Clean Co Clean T Tequila with rum", "Clean T Tequila"];
  const rows = names.map((drinkLabel) => ({ ...coffee(drinkLabel), category: "alcohol-free", priceGbp: 4.5 }));
  expect(venueDisplayMenuUpdates(rows).map((item) => [item.drinkName, item.priceGbp])).toEqual([
    ["Clean Co Clean T Tequila", 4.5],
  ]);
});

it("keeps the leading hash on Rumour's rosé without accepting section headings as drinks", () => {
  const drinkLabel = "#Lou by Peyrassol Rosé";
  const wine = { ...coffee(drinkLabel, "175ml"), category: "wine", priceGbp: 11.2 };
  const rows: UkPriceBundleRow[] = [
    wine,
    { ...wine, drinkLabel: "#Rosé Wine" },
    { ...wine, drinkLabel: "#Lou by Peyrassol Rosé with food" },
    { ...wine, category: "other" },
    { ...wine, lane: "listing-site" },
  ];
  expect(venueDisplayMenuUpdates(rows)).toMatchObject([
    { drinkName: drinkLabel, servingSize: "175ml", priceGbp: 11.2, category: "wine" },
  ]);
});
