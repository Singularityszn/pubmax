import { describe, expect, it } from "vitest";
import { menuBasketItems, menuBasketSubtotalPence } from "@/lib/menuBasket";
import type { Drink } from "@/lib/drinks";
import type { FoodItem } from "@/lib/food";

const testFood: FoodItem = { id: "meal", name: "Synthetic meal", category: "mains", priceGbp: 12, provenance: { source: "Test menu", licence: "test", observedAt: "2026-08-01" }, source: "https://example.com/menu" };
const testDrink: Drink = { id: "soft", name: "Synthetic lemonade", category: "soft-drink", servingSize: "330ml bottle", priceGbp: 5, provenance: { source: "Test menu", licence: "test", observedAt: "2026-08-01", sourceUrl: "https://example.com/menu" } };

describe("admitted menu basket", () => {
  it("adds selected food and alcohol-free drink amounts", () => {
    const rows = menuBasketItems("v", [testFood], [testDrink]);
    expect(menuBasketSubtotalPence(rows, { "food:meal": 1, "drink:soft": 1 })).toBe(1700);
    expect(rows[0]!.evidence.observedAt).toBe("2026-08-01T00:00:00.000Z");
    expect(rows[0]!.serving).toBeNull();
    expect(rows[1]!.serving).toBe("330ml bottle");
  });
  it("excludes demo rows and never rounds fractional pennies into invented prices", () => {
    expect(menuBasketItems("v", [{ ...testFood, provenance: { ...testFood.provenance, source: "seed" } }], [{ ...testDrink, provenance: { ...testDrink.provenance, lane: "demo" } }])).toEqual([]);
    const rows = menuBasketItems("v", [{ ...testFood, priceGbp: 1.234 }], []);
    expect(rows[0]!.unitPence).toBeNull();
    expect(menuBasketSubtotalPence(rows, { "food:meal": 1 })).toBeNull();
  });
  it("gives no subtotal when any chosen item is unpriced or has no whole quantity", () => {
    const rows = menuBasketItems("v", [{ ...testFood, priceGbp: 1.234 }], [testDrink]);
    expect(menuBasketSubtotalPence(rows, { "drink:soft": 2 })).toBe(1000);
    expect(menuBasketSubtotalPence(rows, { "drink:soft": 2, "food:meal": 1 })).toBeNull();
    for (const quantity of [0, -1, 1.5, 101, Number.NaN]) {
      expect(menuBasketSubtotalPence(rows, { "drink:soft": quantity })).toBeNull();
    }
  });
  it("does not substitute a missing serving or date", () => {
    const rows = menuBasketItems("v", [], [{ ...testDrink, servingSize: undefined, provenance: { ...testDrink.provenance, observedAt: null } }]);
    expect(rows[0]).toMatchObject({ serving: null, evidence: { observedAt: null } });
  });
});

it("keeps the source licence attached to every projected menu fact", () => {
  const rows = menuBasketItems("v", [testFood], [testDrink]);
  expect(rows.map((row) => row.evidence)).toEqual([
    expect.objectContaining({ source: "Test menu", licence: "test" }),
    expect.objectContaining({ source: "Test menu", licence: "test" }),
  ]);
});

it("treats an unrecorded published beer serving as a pint and keeps a chosen half", () => {
  const beer: Drink = { ...testDrink, id: "beer", name: "Amstel", category: "beer", servingSize: "unknown", provenance: { ...testDrink.provenance, lane: "drink-price-update" } };
  const half: Drink = { ...beer, id: "half", servingSize: "half", provenance: { ...beer.provenance, source: "Pint Drop", lane: undefined } };
  expect(menuBasketItems("venue-1137z1c", [], [beer, half]).map((row) => row.serving)).toEqual(["pint", "half"]);
});

it("keeps coffee sizes independent when their rating is shared and the menu order changes", () => {
  const coffee: Drink = {
    ...testDrink, id: "latte", name: "Latte", category: "coffee",
    provenance: { ...testDrink.provenance, lane: "drink-price-update" },
  };
  const drinks = [
    { ...coffee, servingSize: "Small", priceGbp: 3 },
    { ...coffee, servingSize: "Large", priceGbp: 4 },
  ];
  const [small, large] = menuBasketItems("v", [], drinks);
  const rows = menuBasketItems("v", [], [...drinks].reverse());
  const quantities = { [small!.id]: 2, [large!.id]: 1 };
  expect(menuBasketSubtotalPence(rows, quantities)).toBe(1000);
});
