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

it("keeps named coffees separate from liqueurs and cocktails", () => {
  const names = ["Dirty chai", "Illy Cappuccino", "Illy Double Espresso", "Illy Espresso", "Illy Flat White", "Illy Latte",
    "Caramel Nutcracker Latte", "Greek Frappé", "Toffee Nut Crunch Latte", "BICERIN", "CAFFE SHAKERATO",
    "Chocco-latte", "Choccoccino"];
  const menu = [...names, "Illy Espresso Martini", "Dirty chai with rum", "BICERIN liqueur", "Greek Frappé cocktail"];
  expect(venueDisplayMenuUpdates(menu.map((label) => coffee(label))).map((row) => row.drinkName)).toEqual(names);
});

it("keeps the printed hot choice separate from iced coffee", () => {
  const names = ["Hot Americano", "Hot Latte", "Hot Mocha", "Americano Black Coffee", "Espresso Coffee", "Mocha Coffee"];
  const menu = names.concat("Hot Latte Martini", "Mocha Coffee with rum").map((name) => coffee(name, "Not stated"));
  expect(venueDisplayMenuUpdates(menu).map((row) => row.drinkName)).toEqual(names);
});

it("recognises the five no-alcohol names only at the menus that identify them", () => {
  const mocktail = { ...coffee("Pandino", "Not stated"), menuOnly: true as const, category: "alcohol-free" };
  const classics = ["Margarita", "Mule", "Highball", "Spritz"].map((drinkLabel) => ({
    ...mocktail, venueId: "venue-uk-n1436096930", drinkLabel, sourceUrl: "https://hinterland.bar/food-drink",
  }));
  const menu = [...classics, { ...mocktail, venueId: "venue-uk-n815265120", sourceUrl: "http://www.69colebrookerow.com/menu" }];
  expect(venueDisplayMenuUpdates(menu).map((row) => row.drinkName)).toEqual(menu.map((row) => row.drinkLabel));
  for (const drink of menu) {
    expect(venueDisplayMenuUpdates([
      { ...drink, venueId: "other-bar" },
      { ...drink, sourceUrl: "https://example.org/beer" },
      { ...drink, drinkLabel: "Whisky Sour" },
    ])).toEqual([]);
  }
});

it("keeps the non-alcoholic spiced rum punch tied to the S.O.A.K. menu", () => {
  const drink = {
    ...coffee("Mango non rum punch", "Not stated"), category: "alcohol-free", priceGbp: 9, menuOnly: true as const,
    venueId: "venue-uk-n3896538607", publisher: "soakcocktailco.co.uk",
    sourceUrl: "https://soakcocktailco.co.uk/wp-content/uploads/2025/11/S.O.A.K-cocktail-menu-25-26.pdf",
  };
  expect(venueDisplayMenuUpdates([drink])).toMatchObject([{ drinkName: "Mango non rum punch", menuOnly: true }]);
  expect(venueDisplayMenuUpdates([
    { ...drink, drinkLabel: "Mango rum punch" }, { ...drink, venueId: "another" },
    { ...drink, sourceUrl: "https://soakcocktailco.co.uk/" }, { ...drink, menuOnly: undefined },
  ])).toEqual([]);
});

it("keeps BIANCO only on Bar Termini's coffee menu", () => {
  const brew = {
    ...coffee("BIANCO", "Not stated"), venueId: "venue-uk-n4917918321", priceGbp: 4,
    publisher: "bar-termini-soho.com", sourceUrl: "http://bar-termini-soho.com/menu",
  };
  expect(venueDisplayMenuUpdates([brew])).toMatchObject([{ drinkName: "BIANCO", priceGbp: 4 }]);
  expect(venueDisplayMenuUpdates([{ ...brew, venueId: "other" }, { ...brew, sourceUrl: brew.sourceUrl + "/bar" }])).toEqual([]);
});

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

it("keeps the Anchor's two Americano measures distinct", () => {
  const rows = [coffee("Americano w/Milk", "Medium"), { ...coffee("Americano w/Milk", "Large"), priceGbp: 4.4 }];
  expect(venueDisplayMenuUpdates(rows)).toMatchObject([
    { servingSize: "Medium", priceGbp: 3.5 }, { servingSize: "Large", priceGbp: 4.4 },
  ]);
});

it("keeps both sizes of a combined black and white Americano without treating them as two drinks", () => {
  const name = "Black /White Americano";
  const regular = { ...coffee(name, "Regular"), priceGbp: 3 };
  const large = coffee(name, "Large");
  const mixed = coffee(name + " with whisky", "Large");
  expect(venueDisplayMenuUpdates([regular, large, mixed])).toMatchObject([
    { drinkName: name, servingSize: "Regular", priceGbp: 3 },
    { drinkName: name, servingSize: "Large", priceGbp: 3.5 },
  ]);
});

it.each([
  "Dirty Chai Latte", "Cream Floater Coffee", "Flavoured Latte", "Café Macchiato",
  "Gingerbread cappuccino", "Pumpkin spiced latte", "GINGER & CINNAMON LATTE", "STICKY TOFFEE LATTE",
  "Americano (black)", "Americano (milk)", "White Chocolate Mocha",
  "DIRTY MACHA (COFFEE)", "DOUBLE MACHIATO", "ICED SPANISH LATTE", "MACHIATO",
  "Lavender Latte",
  "Doppio", "DOUBLE ESPRESSO MACHIATO",
  "Classic Iced Latte", "Matcha Iced Latte", "Pistachio Iced Latte", "Tiramisu Iced Latte",
  "Toffee Iced Latte", "Ube Vanilla Iced Latte", "Pot of Filter Coffee", "Iced Coffee / Latte", "Mocha (milk or dark)",
])("keeps the printed drink %s separate from liqueur coffees", (label) => {
  expect(venueDisplayMenuUpdates([coffee(label)])).toMatchObject([{ drinkName: label }]);
  expect(venueDisplayMenuUpdates([coffee(label + " with whisky")])).toEqual([]);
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

it("shows Element's named alcohol-free drinks without including cocktails made with spirits", () => {
  const drinks = ["Nozeco", "Marg-No-Rita", "Margarita", "Nozeco with gin", "Marg-No-Rita with tequila", "Prosecco"]
    .map((label) => ({ ...coffee(label), category: "alcohol-free" }));
  expect(venueDisplayMenuUpdates(drinks).map((drink) => drink.drinkName)).toEqual(["Nozeco", "Marg-No-Rita"]);
});

it("shows Spanish coffees and flavoured cappuccinos without including coffee liqueurs", () => {
  const coffees = [
    "CAFÉ SOLO / DOBLE", "CAFÉ CORTADO", "CAFÉ BOMBÓN", "CAFÉ CON LECHE",
    "Cappuccino - Pumpkin Spiced", "Cappuccino - Gingerbread", "Cappuccino - Hazelnut",
    "Cappuccino - Vanilla", "Cappuccino - Caramel", "Café-Latte", "americano", "flat white",
    "expresso", "flat whites", "FLAT WHITE COFFEE", "PLAIN LATTE", "White coffee decaff", "Caffe Mocha",
  ];
  const mixed = ["CAFÉ BOMBÓN with rum", "CAFÉ TRIFÁSICO", "Cappuccino - Baileys", "Café con leche martini", "café-latte with rum"];
  const menu = venueDisplayMenuUpdates([...coffees, ...mixed].map((label) => coffee(label)));
  expect(menu.map((row) => row.drinkName)).toEqual(coffees);
});

it("limits the Highwood's zero-alcohol gin and tonic to its printed festive menu", () => {
  const fizz = {
    ...coffee("Gin-gle Bell Fizz", "Not stated"), category: "alcohol-free", venueId: "venue-uk-w62235164",
    publisher: "inapub.co.uk", sourceUrl: "https://www.inapub.co.uk/uploads/dbfiles/d1852c01de9e4f95a8bb6aa9a052bc5e.pdf",
  };
  expect(venueDisplayMenuUpdates([fizz])).toMatchObject([{ drinkName: "Gin-gle Bell Fizz", priceGbp: 3.5 }]);
  expect(venueDisplayMenuUpdates([
    { ...fizz, venueId: "another-pub" }, { ...fizz, sourceUrl: "https://example.org/drinks" },
    { ...fizz, drinkLabel: "Gin-gle Bell Fizz with rum" },
  ])).toEqual([]);
});

it("requires the reviewed zero-strength recipes for otherwise ambiguous drink names", () => {
  const drinks = [
    {
      ...coffee("Summit", "Not stated"), category: "alcohol-free", venueId: "venue-uk-n12591246001",
      sourceUrl: "https://static1.squarespace.com/static/60d44fac90b59c70d342d361/t/6b1fc4effaf0f646c9e54045/1797244143746/PDF+Menu+for+Sales.pdf",
    },
    {
      ...coffee("Nojito", "Not stated"), category: "alcohol-free", venueId: "venue-uk-n5621670821",
      sourceUrl: "https://orielsexeter.co.uk/wp-content/uploads/2026/05/NEW-COCKTAIL-MENUS-May.pdf",
    },
    {
      ...coffee("Greenhouse", "Not stated"), category: "alcohol-free", venueId: "venue-uk-n6432683138",
      sourceUrl: "https://www.clementineandco.co.uk/full-menu.html",
    },
    {
      ...coffee("Cinderella", "Not stated"), category: "alcohol-free", venueId: "venue-uk-n5349615442",
      sourceUrl: "https://thecrownwoodstock.com/menus/drinks.pdf",
    },
    {
      ...coffee("No-RumTing", "Not stated"), category: "alcohol-free", venueId: "venue-uk-w360900233",
      sourceUrl: "https://britishoakalehouse.co.uk/wp-content/uploads/2026/08/BO-Drinks-Menu-26.pdf",
    },
    {
      ...coffee("Caleno Light & Zesty Gin", "50ml"), category: "alcohol-free", venueId: "venue-uk-w140155909",
      sourceUrl: "https://thespiritvaults.co.uk/wp-content/uploads/2026/10/The-Spirit-Vaults-Drinks-Selection-Wine-Menu-2026.pdf",
    },
  ];
  expect(venueDisplayMenuUpdates(drinks).map((row) => row.drinkName)).toEqual(drinks.map((row) => row.drinkLabel));
  expect(venueDisplayMenuUpdates(drinks.map((row) => ({ ...row, venueId: "wrong-pub" })))).toEqual([]);
  expect(venueDisplayMenuUpdates(drinks.map((row) => ({ ...row, sourceUrl: "https://example.org/other-menu" })))).toEqual([]);
});

it("distinguishes a hot or iced dirty chai and peppermint mocha from alcoholic variants", () => {
  const plain = ["HOT DIRTY CHAI LATTE", "ICED DIRTY CHAI LATTE", "PEPPERMINT MOCHA"];
  const menu = [...plain, "PEPPERMINT MOCHA WITH RUM", "ICED DIRTY CHAI LATTE MARTINI"];
  expect(venueDisplayMenuUpdates(menu.map((label) => coffee(label))).map((r) => r.drinkName)).toEqual(plain);
});

it("preserves punctuation on the Fountain Inn's two named wine bottles", () => {
  const wines = ["#BIO Organic Prosecco", "“When Life Gives You Oranges” Vin Orange"];
  const rows = wines.map((name) => ({
    ...coffee(name, "750ml bottle"), venueId: "venue-uk-w544749130", category: "wine", priceGbp: 30,
    sourceUrl: "https://static1.squarespace.com/static/65c12eddfd8942739c1b8366/t/6ad39ec2f761984778486593/1792253634350/WINE+MENU+2026.pdf",
    publisher: "static1.squarespace.com",
  }));
  expect(venueDisplayMenuUpdates(rows).map((row) => row.drinkName)).toEqual(wines);
  expect(venueDisplayMenuUpdates(rows.map((row) => ({ ...row, venueId: "wrong-branch" })))).toEqual([]);
  expect(venueDisplayMenuUpdates(rows.map((row) => ({ ...row, drinkLabel: "#BIO dinner menu" })))).toEqual([]);
});

it("keeps the printed coffee sizes and styles separate from alcoholic recipes", () => {
  const names = [
    "AMERICANO WITH HOT MILK", "Americano with cold milk", "Regular latte", "Large latte",
    "REGULAR CAPPUCCINO", "Fresh Ground Coffee", "Canton Blend Filter Coffee", "Milky Coffee",
    "Cold Brew", "Cold Brew Tonic", "Dbl Espresso", "Long Black", "Short Black", "Spanish Latte", "Piccolo",
  ];
  const extras = ["Cold Brew Martini", "Spanish Latte with rum", "Piccolo Prosecco", "Glayva coffee", "Large latte with Baileys"];
  const menu = venueDisplayMenuUpdates([...names, ...extras].map((name) => coffee(name)));
  expect(menu.map((row) => row.drinkName)).toEqual(names);
});

it("keeps the Grantham Arms mocktail on its own menu", () => {
  const item = {
    ...coffee("COSMOTINI"), category: "alcohol-free", venueId: "venue-uk-n6231357280",
    sourceUrl: "https://granthamarms.co.uk/wp-content/uploads/2025/10/Cocktail-Menu.pdf",
    publisher: "granthamarms.co.uk",
  };
  const others = [{ ...item, venueId: "another-pub" }, { ...item, sourceUrl: "https://granthamarms.co.uk/spirits" }];
  expect(venueDisplayMenuUpdates(others)).toEqual([]);
  expect(venueDisplayMenuUpdates([item]).map((row) => row.drinkName)).toEqual(["COSMOTINI"]);
});

it("recognises the Pig and Fiddle and Hanging Gate coffee labels without admitting cocktails", () => {
  const plain = ["Gingerbread Latte", "EXPRESSO COFFEE", "FRESH BREWED COFFEE"];
  const mixed = ["Gingerbread Latte with rum", "EXPRESSO COFFEE MARTINI", "Whisky and fresh brewed coffee"];
  const shown = venueDisplayMenuUpdates([...plain, ...mixed].map((name) => coffee(name)));
  expect(shown.map((row) => row.drinkName)).toEqual(plain);
});

it("shows the printed coffee choices without adding liqueur variants", () => {
  const names = ["Flat-White", "Café-Mocha", "Mocha with Cream", "Single Espresso or Macchiato",
    "Double Espresso or Macchiato", "ice latte", "Casa Espresso French Press"];
  const rows = [...names, "Mocha with Cream and Rum", "Espresso Martini or Macchiato"].map((label) => coffee(label));
  expect(venueDisplayMenuUpdates(rows).map((row) => row.drinkName)).toEqual(names);
});

it("accepts the same mocktail name at two reviewed branches without sharing their source", () => {
  const label = { ...coffee("Nojito", "Not stated"), category: "alcohol-free", menuOnly: true as const };
  const crab = { ...label, venueId: "venue-uk-n8718393385", sourceUrl: "https://www.crabandbeacon.com/dining/cocktail-menu" };
  const duke = { ...label, venueId: "venue-uk-w355813190", sourceUrl: "https://www.dukebar.com/menu/menu.pdf" };
  expect(venueDisplayMenuUpdates([crab, duke]).map((row) => row.venueKey)).toEqual([crab.venueId, duke.venueId]);
  expect(venueDisplayMenuUpdates([{ ...crab, venueId: duke.venueId }, { ...duke, sourceUrl: crab.sourceUrl }])).toEqual([]);
});

it("keeps a cocktail that sounds like merchandise restricted to its own drinks menu", () => {
  const drink = {
    ...coffee("THE WET T-SHIRT", "Not stated"), category: "cocktail", menuOnly: true as const,
    priceGbp: 11.5, venueId: "venue-uk-n2127679448",
    sourceUrl: "https://www.boozycow.com/downloads/BOOZY_DRINKS_web_Sep26.pdf",
  };
  expect(venueDisplayMenuUpdates([drink])).toMatchObject([{ drinkName: drink.drinkLabel, menuOnly: true }]);
  expect(venueDisplayMenuUpdates([
    { ...drink, venueId: "another-pub" }, { ...drink, sourceUrl: "https://www.boozycow.com/shop" },
    { ...drink, category: "beer" }, { ...drink, menuOnly: undefined }, { ...drink, drinkLabel: "T-shirt" },
  ])).toEqual([]);
});

it("requires a reviewed item price before displaying a line that resembles a heading", () => {
  const beer = {
    ...coffee("Alcohol-free Beer", "Bottle"), category: "alcohol-free", priceGbp: 3,
    menuOnly: true as const, venueId: "venue-uk-n4202306994", sourceUrl: "https://www.gilbertscafebar.com/menu",
  };
  const mocktails = {
    ...beer, drinkLabel: "Mocktails (virgin mojito, sex on the beach, aperol, hugo, campari)",
    servingSize: "Not stated", venueId: "venue-uk-n11763544589", priceGbp: 7,
    sourceUrl: "https://paisawinebar.com/wp-content/uploads/2026/11/MenuShortBottle-6.pdf",
  };
  const drinks = [beer, mocktails];
  expect(venueDisplayMenuUpdates(drinks).map((row) => row.priceGbp)).toEqual([3, 7]);
  expect(venueDisplayMenuUpdates([
    { ...beer, servingSize: "Pint" }, { ...beer, menuOnly: undefined }, { ...beer, venueId: "another-branch" },
    { ...mocktails, priceGbp: 9 }, { ...mocktails, sourceUrl: beer.sourceUrl }, { ...mocktails, drinkLabel: "Mocktails" },
  ])).toEqual([]);
});

it("keeps a quoted wine name on its printed branch page", () => {
  const wine: UkPriceBundleRow = {
    ...coffee("“EL BOMBERO” Carinena, Spain, 15%", "Not stated"),
    venueId: "venue-uk-w393881994", category: "wine", publisher: "theharearms.co.uk",
    menuOnly: true, sourceUrl: "https://theharearms.co.uk/red-wines/", priceGbp: 16.5,
  };
  expect(venueDisplayMenuUpdates([wine])).toMatchObject([{ drinkName: wine.drinkLabel }]);
  expect(venueDisplayMenuUpdates([
    { ...wine, sourceUrl: "https://theharearms.co.uk/white-wines/" },
    { ...wine, venueId: "another-pub" },
    { ...wine, drinkLabel: "“EL BOMBERO” with a meal" },
  ])).toEqual([]);
});
