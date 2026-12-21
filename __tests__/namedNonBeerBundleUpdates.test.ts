import { expect, it } from "vitest";
import { namedBundleMenuUpdates } from "@/lib/venuePriceUpdates";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { venueMenuForInspector } from "@/lib/venueMenu";
const coffee: UkPriceBundleRow = { venueId: "pub-1", name: "Pub", category: "coffee", priceGbp: 2.5, lane: "site-harvest", standing: "listed", sourceUrl: "https://example.com/menu", publisher: "example.com", observedAt: "2026-10-25T10:00:00Z", basis: null, sampleSize: null, drinkLabel: "Single Espresso" };
it("keeps named prices with future, invalid, and missing dates", () => {
  const dates = ["2099-01-01", "invalid", ""];
  const rows = dates.map((observedAt) => ({ ...coffee, category: "wine", drinkLabel: "House Malbec", servingSize: "175ml", priceGbp: 8, observedAt }));
  expect(namedBundleMenuUpdates(rows, Date.parse("2026-10-25T12:00:00Z"))).toEqual(dates.map((observedAt) => expect.objectContaining({ drinkName: "House Malbec", priceGbp: 8, observedAt })));
});
it("shows harvested beer, wine and soft drinks in the venue sheet menu with their stated servings", () => {
  const observations = [
    { ...coffee, category: "beer", drinkLabel: "Neck Oil", priceGbp: 3.5, servingSize: "Half pint" },
    { ...coffee, category: "wine", drinkLabel: "House Malbec", priceGbp: 6.5, servingSize: "175ml" },
    { ...coffee, category: "soft-drink", drinkLabel: "Ginger Beer", priceGbp: 3.8, servingSize: "330ml" },
  ];
  const menu = venueMenuForInspector({ id: coffee.venueId, prices: [] },
    namedBundleMenuUpdates(observations, Date.parse("2026-10-25T12:00:00Z")));
  expect(menu).toEqual(expect.arrayContaining(observations.map((row) => expect.objectContaining({
    category: row.category, name: row.drinkLabel, priceGbp: row.priceGbp, servingSize: row.servingSize,
  }))));
});
it("carries a named coffee observation and its source date to the published menu lane", () => {
  expect(namedBundleMenuUpdates([coffee], Date.parse("2026-10-25T12:00:00Z"))).toEqual([{ venueKey: "pub-1", drinkName: "Single Espresso", category: "coffee", priceGbp: 2.5, source: { label: "example.com", url: "https://example.com/menu", licence: "Published menu price facts" }, observedAt: coffee.observedAt, lane: "publisher" }]);
});
it("keeps listed macchiatos and named Americanos separate from coffee liqueurs", () => {
  const coffees = ["Caramel Macchiato", "Iced Caramel Macchiato", "Decaf White Americano", "Oat Drink Americano",
    "Large Black Americano", "Large Cafe Latte", "Lavazza Decaf Coffee", "Decaf Cappucino",
    "Iced Black Coffee", "Decaf Iced Milky Coffee", "Iced Biscoff Latte", "Iced Vanilla Latte - Oat Drink"];
  const rows = [...coffees, "Caramel Macchiato Liqueur", "Iced Coffee Liqueur", "Irish Coffee", "Cazcabel Coffee"].map((drinkLabel) => ({ ...coffee, drinkLabel }));
  expect(namedBundleMenuUpdates(rows).map((row) => row.drinkName)).toEqual(coffees);
});
it("keeps liqueurs, neighbouring spirits and unlabelled rows out of the menu adapter, and keeps old rows", () => {
  expect(namedBundleMenuUpdates([{ ...coffee, drinkLabel: "Cazcabel Coffee" }, { ...coffee, drinkLabel: "Patrón Silver" }, { ...coffee, drinkLabel: undefined }, { ...coffee, category: "alcohol-free", drinkLabel: "Espolon Reposado 40%" }], Date.parse("2026-10-25T12:00:00Z"))).toEqual([]);
  expect(namedBundleMenuUpdates([{ ...coffee, observedAt: "2024-01-01" }], Date.parse("2026-10-25T12:00:00Z"))).toHaveLength(1);
});
it("preserves the listed alcohol-free glass price and never creates a community observation", () => {
  const rows = namedBundleMenuUpdates([{ ...coffee, category: "alcohol-free", priceGbp: 8.6, drinkLabel: "Nooh La Coste Rosé, Provence 22kcal per 125ml serve Glass" }], Date.parse("2026-10-25T12:00:00Z"));
  expect(rows[0]).toMatchObject({ category: "alcohol-free", priceGbp: 8.6, lane: "publisher", observedAt: coffee.observedAt });
});
it("rejects observed section headings, fragments and an alcoholic sherry in the AF category", () => {
  const labels = ["Non-Alcoholic Bottles", "Non-Alcoholic", "onade 49 kcal Non-Alcoholic Sparkling Wines Steinbock Riesling, Germany S 125ml", "£ 166.95 Price range:", "SONDER MOCKTAILS 0.0% abv", "Australia", "Tanqueray Alcohol Free 70cl", "Harveys Sherry 50ml", "Beer and Cider Beavertown Lazer Crush (0.3%) 330ml"];
  expect(namedBundleMenuUpdates(labels.map((drinkLabel) => ({ ...coffee, category: "alcohol-free", drinkLabel })), Date.parse("2026-10-25T12:00:00Z"))).toEqual([]);
});
it("uses the product's 0.5 percent low-no ceiling without matching the fractional digit as alcoholic ABV", () => {
  const low = ["Erdinger Alkoholfrei 0.5% / 500ml", "Beavertown Lazer Crush (0.3%) 330ml", "Alcohol-free example 0.0%"];
  expect(namedBundleMenuUpdates(low.map((drinkLabel) => ({ ...coffee, category: "alcohol-free", drinkLabel })), Date.parse("2026-10-25T12:00:00Z"))).toHaveLength(3);
  expect(namedBundleMenuUpdates([{ ...coffee, category: "alcohol-free", drinkLabel: "Alcohol-free example 0.6%" }], Date.parse("2026-10-25T12:00:00Z"))).toEqual([]);
});
it("keeps unmeasured price columns out of the menu instead of merging them into one drink", () => {
  const column = { ...coffee, venueId: "venue-1137z1c", category: "whisky", drinkLabel: "Evan Williams Black Label", servingSize: "unknown", priceColumn: 1, priceGbp: 5.4 };
  expect(namedBundleMenuUpdates([column, { ...column, priceColumn: 2, priceGbp: 9.4 }], Date.parse("2026-10-25T12:00:00Z"))).toEqual([]);
});

it("keeps the printed names of filter coffee and café drinks without admitting liqueurs or mixed labels", () => {
  const plain = ["Fresh Filter Coffee", "Café Latte", "Cafe Mocha", "Café Mocha", "Coffee (Cafetière)", "Selections of Coffees",
    "Flat White (V)", "White Americano (V)", "Black Americano (V)", "AMERICANO BLACK", "Iced Black Coffee (V)"];
  const ambiguous = ["Irish Coffee", "Café Latte Liqueur", "Coffee & Brandy", "Mocha Martini", "Café Latte / Mocha",
    "Irish Coffee (Cafetière)", "Selections of Coffees with Liqueur", "Irish Coffee (V)", "Espresso Martini (V)",
    "Coffee & Cake (V)", "Flat White (V) with syrup", "Iced Black Coffee Liqueur (V)"];
  const rows = [...plain, ...ambiguous].map(drinkLabel => ({ ...coffee, drinkLabel }));
  expect(namedBundleMenuUpdates(rows).map(update => update.drinkName)).toEqual(plain);
});

it("accepts ordinary coffee names and cafetiere portions while rejecting liqueurs", () => {
  const plain = ["Black Coffee", "Mochaccino", "Taylor’s Coffee", "Taylor's Coffee", "Cafetiere for One", "Cafetière for Two", "Instant Coffee"];
  const mixed = ["Black Coffee Liqueur", "Black Coffee & Cake", "Mochaccino Martini", "Irish Instant Coffee", "Taylor’s Coffee Liqueur", "Cafetiere for Two & Cake"];
  const rows = [...plain, ...mixed].map(drinkLabel => ({ ...coffee, drinkLabel }));
  expect(namedBundleMenuUpdates(rows).map(update => update.drinkName)).toEqual(plain);
});

it("keeps named espresso drinks without promoting chai, liqueurs or extra syrup", () => {
  const named = ["Latte Macchiato", "Double Espresso Macchiato", "Café Americano", "Caffe Latte", "Caffé Latte",
    "Hazelnut Latte", "Toffee Nut Latte"];
  const other = ["Chai Tea Latte", "Turmeric Latte", "Irish Latte", "Espresso Martini", "Hazelnut Latte Liqueur",
    "Latte Macchiato syrup", "Café Americano & Cake", "Toffee Nut Latte Extra Shot", "Double Espresso Macchiato Martini"];
  const rows = [...named, ...other].map(drinkLabel => ({ ...coffee, drinkLabel }));
  expect(namedBundleMenuUpdates(rows).map(update => update.drinkName)).toEqual(named);
});

it("keeps flavoured lattes separate from syrups and coffee liqueurs", () => {
  const labels = ["Vanilla Latte", "Caramel Latte", "Iced Vanilla Latte", "Iced Caramel Latte"];
  const input = [...labels, "Caramel syrup", "Vanilla Latte Liqueur", "Iced Vanilla Martini"];
  expect(namedBundleMenuUpdates(input.map(drinkLabel => ({ ...coffee, drinkLabel })))
    .map(r => r.drinkName)).toEqual(labels);
});

it("allows a quoted wine initial without accepting punctuation fragments", () => {
  const label = "'P' Alpha Zeta, Pinot Grigio";
  const rows = [label, "'P'", "'P' 11", "' sample"].map(drinkLabel =>
    ({ ...coffee, category: "wine", drinkLabel, servingSize: "175ml", priceGbp: 9 }));
  expect(namedBundleMenuUpdates(rows).map(r => r.drinkName)).toEqual([label]);
});

it("keeps exact no-alcohol names in the operator menu without including the gin beside them", () => {
  const names = ["Strykk Not Gin", "Botivo", "Tanqueray Zero Gin", "Tanqueray Gin", "Botivo with gin", "Strykk Not Gin 40%"];
  const rows = names.map((drinkLabel) => ({ ...coffee, drinkLabel, category: "alcohol-free", servingSize: "25ml" }));
  expect(namedBundleMenuUpdates(rows).map((item) => item.drinkName)).toEqual([
    "Strykk Not Gin", "Botivo", "Tanqueray Zero Gin",
  ]);
});

it("keeps the distillery spelling of anCnoc without accepting lower-case menu text", () => {
  const rows: UkPriceBundleRow[] = ["anCnoc Peated Sherry", "a peated sherry", "anCnoc Peated Sherry with food"].map(
    (drinkLabel) => ({ ...coffee, drinkLabel, category: "whisky", servingSize: "25ml", priceGbp: 3.9 }),
  );
  expect(namedBundleMenuUpdates(rows)).toMatchObject([
    { drinkName: "anCnoc Peated Sherry", category: "whisky", servingSize: "25ml", priceGbp: 3.9 },
  ]);
});

it("keeps the Stackpole Inn coffee spelling only for the reviewed menu", () => {
  const drink: UkPriceBundleRow = {
    ...coffee, venueId: "venue-uk-n531918990", publisher: "stackpoleinn.co.uk",
    sourceUrl: "https://www.stackpoleinn.co.uk/pdf/5e269ef2578c2863aae6f5e6b445ac64.pdf",
    drinkLabel: "Late", servingSize: "Not stated", priceGbp: 4,
  };
  const rows = [drink, { ...drink, venueId: "other" }, { ...drink, sourceUrl: "https://example.org/drinks" }];
  expect(namedBundleMenuUpdates(rows)).toMatchObject([
    { venueKey: drink.venueId, drinkName: "Late", category: "coffee", priceGbp: 4 },
  ]);
});
