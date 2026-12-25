import { describe, expect, it } from "vitest";
import { genuineTeaListing } from "@/lib/genuineTea";

describe("genuine tea listings", () => {
  it.each([
    { category: "cocktail", drinkLabel: "Long Island Iced Tea", servingSize: "Cocktail" },
    { category: "soft-drink", drinkLabel: "Peach Iced Tea" },
    { category: "alcohol-free", drinkLabel: "Social Iced Tea" },
    { category: "shot", drinkLabel: "Green Tea", servingSize: "Shot" },
    { category: "gin", drinkLabel: "Masons of Yorkshire Tea", servingSize: "50ml" },
    { category: "other", drinkLabel: "Hogs Back TEA" },
    { category: "other", drinkLabel: "Passionfruit & Strawberry Bubble Tea" },
    { category: "other", drinkLabel: "Fruitebubble Tea" },
    { category: "soft-drink", drinkLabel: "Peach Tea Lemonade" },
    { category: "other", drinkLabel: "Afternoon tea" },
    { category: "other", drinkLabel: "Tea and Coffee" },
    { category: "other", drinkLabel: "Tea", servingSize: "Pot for two" },
    { category: "other", drinkLabel: "Green Tea", servingSize: "Half bottle" },
  ])("refuses what is not a cup or pot of tea: %j", (row) => {
    expect(genuineTeaListing(row)).toBeNull();
  });
});
