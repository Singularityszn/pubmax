import { describe, expect, it } from "vitest";
import { genuineTeaListing } from "@/lib/genuineTea";

describe("genuine tea listings", () => {
  it.each([
    [{ category: "other", drinkLabel: "Tea - free refills", servingSize: "Cup" }, "Cup"],
    [{ category: "other", drinkLabel: "Twinings decaf tea - free refills", servingSize: "Not stated" }, null],
    [{ category: "other", drinkLabel: "EARL GREY TEA", servingSize: "Pot for one" }, "Pot"],
    [{ category: "other", drinkLabel: "Pot of English Breakfast Tea", servingSize: "Not stated" }, "Pot"],
    [{ category: "soft-drink", drinkLabel: "Lemon & Ginger Tea", servingSize: "Mug" }, "Cup"],
    [{ category: "coffee", drinkLabel: "Tea" }, null],
    [{ category: "other", drinkLabel: "Tea", servingSize: "M" }, "M"],
    [{ category: "other", drinkLabel: "Chai Tea", servingSize: "L" }, "L"],
    [{ category: "other", drinkLabel: "Tea", servingSize: "Single drink" }, "Single drink"],
    [{ category: "other", drinkLabel: "Breakfast Tea", servingSize: "Reg" }, "Reg"],
    [{ category: "other", drinkLabel: "Tea", servingSize: "For one" }, "For one"],
  ])("keeps a hot tea for one: %j", (row, serving) => {
    expect(genuineTeaListing(row)).toEqual({ serving });
  });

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
