import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  MIN_DISHES_FOR_MENU,
  pageStatesAFoodMenu,
  readVenueFoodPrices,
} from "@/lib/harvest/ukFoodCrawl";

const FIXTURES = path.join(__dirname, "fixtures", "uk-food");
const fixture = (name: string) => readFileSync(path.join(FIXTURES, name), "utf8");
const dishes = (reading: ReturnType<typeof readVenueFoodPrices>) =>
  reading.kept.map((dish) => `${dish.category}|${dish.itemName}|${dish.priceGbp}`);

describe("readVenueFoodPrices: a served food menu", () => {
  const reading = readVenueFoodPrices(fixture("served-menu.html"), "html");

  it("keeps every dish the menu states, filed under the section it sits in", () => {
    expect(dishes(reading)).toEqual([
      "starters|Soup of the Day|6.5",
      "starters|Salt & Pepper Squid|8.95",
      "starters|Chicken Liver Parfait|7.95",
      "mains|Beer-Battered Haddock|17.5",
      "mains|Steak & Ale Pie|16.95",
      "mains|Wild Mushroom Risotto (v)|14.5",
      "mains|8oz Sirloin Steak|26",
      "burgers|Classic Beef Burger|15.5",
      "sides|Skin-on Fries|4.5",
      "sides|Onion Rings|4",
      "desserts|Sticky Toffee Pudding|7.5",
    ]);
    expect(pageStatesAFoodMenu(reading)).toBe(true);
  });

  it("quotes the menu's own words, so a curator can check the row against the page", () => {
    const haddock = reading.kept.find((dish) => dish.itemName === "Beer-Battered Haddock");
    expect(haddock?.quote).toBe("Beer-Battered Haddock / Chunky chips, mushy peas, tartare sauce. / £17.50");
    for (const dish of reading.kept) {
      expect(dish.quote).toContain(dish.itemName);
      // The figure kept is the figure the quote states.
      const stated = [...dish.quote.matchAll(/£\s?(\d+(?:\.\d{2})?)/g)].map((match) => Number(match[1]));
      expect(stated, dish.itemName).toEqual([dish.priceGbp]);
    }
  });

  it("reads no figure out of a script, and none below an end-of-menu heading", () => {
    // The page carries "£99.00" in a script blob and "Treat someone £25" under
    // Gift Cards: neither is a dish.
    expect(reading.kept.some((dish) => dish.priceGbp === 99 || dish.priceGbp === 25)).toBe(false);
  });
});

describe("a page that is not a menu yields nothing", () => {
  it("a home page's promo figures fall below the menu floor", () => {
    const reading = readVenueFoodPrices(fixture("home.html"), "html");
    expect(reading.drops["offer-or-add-on"]).toBe(1); // "Sunday roast from £18.95"
    expect(reading.kept.length).toBeLessThan(MIN_DISHES_FOR_MENU);
    expect(pageStatesAFoodMenu(reading)).toBe(false);
  });
});

describe("the line rules", () => {
  const one = (html: string) => readVenueFoodPrices(`<h2>Mains</h2><ul>${html}</ul>`, "html");

  it("refuses per-head and set-menu figures", () => {
    for (const line of ["Sunday Roast £24 per person", "Set menu £30", "Three courses £35", "Burger + £2 for cheese"]) {
      expect(one(`<li>${line}</li>`).drops["offer-or-add-on"], line).toBe(1);
    }
  });
});
