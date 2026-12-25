// @vitest-environment jsdom

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import FoodMenu from "@/components/food/FoodMenu";
import type { FoodItem } from "@/lib/food";
import { venueFoodMenuForInspector } from "@/lib/venueFoodMenu";
import {
  parseFoodPriceUpdates,
} from "@/lib/foodPriceUpdates";

const item = {
  id: "food-lunch",
  name: "Vegetable curry",
  category: "mains",
  priceGbp: 12.5,
  source: "https://www.theeagle.co.uk/food-drink",
  provenance: { source: "Young's official menu", licence: "Attributed price facts", observedAt: "2026-07-11T12:00:00Z" },
} satisfies FoodItem;

function renderFood(overrides: Partial<FoodItem> = {}) {
  return renderToStaticMarkup(createElement(FoodMenu, { items: [{ ...item, ...overrides }], venueName: "The Eagle" }));
}

describe("food menu price evidence", () => {
  it.each([
    { order: "oldest first", dietary: [], label: "withdrawn" },
    { order: "newest first", dietary: [], label: "withdrawn" },
    { order: "oldest first", dietary: ["vegetarian"], label: "vegetarian" },
    { order: "newest first", dietary: ["vegetarian"], label: "vegetarian" },
  ])("keeps $label dietary evidence and published zero calories with rows $order", ({ order, dietary, label }) => {
    const source = {
      label: "Menu publisher",
      url: "https://example.com/menu",
      licence: "Attributed menu facts",
    };
    const original = {
      venueKey: "menu-history-test",
      itemName: "Soup (one bowl)",
      category: "starters",
      priceGbp: 5,
      caloriesKcal: 52,
      dietary: ["vegan"],
      source,
      observedAt: "2026-10-12T12:00:00.000Z",
    };
    const rows = [
      original,
      { ...original, caloriesKcal: 0, dietary, observedAt: "2026-10-13T12:00:00.000Z",
        caloriesProvenance: { source: "Untrusted input", sourceUrl: "https://example.com/untrusted", observedAt: "2026-10-14T12:00:00.000Z", licence: "Unknown" } },
      { ...original, priceGbp: 6, caloriesKcal: undefined, dietary: undefined,
        source: { ...source, label: "New price publisher", url: "https://example.com/prices" },
        observedAt: "2026-10-14T12:00:00.000Z" },
    ];
    const updates = parseFoodPriceUpdates(order === "newest first" ? rows.toReversed() : rows, Date.parse("2026-10-15T12:00:00.000Z"));
    const items = venueFoodMenuForInspector({ id: "menu-history-test", prices: [] }, updates);
    const doc = new DOMParser().parseFromString(renderToStaticMarkup(createElement(FoodMenu, { items })), "text/html");
    expect(doc.querySelectorAll(".drinkRow")).toHaveLength(1);
    expect(doc.querySelector(".drinkName")?.textContent).toBe("Soup (one bowl)");
    expect(doc.querySelector(".drinkPrice")?.textContent).toBe("£6.00");
    expect(doc.querySelector(".drinkRowSide a")).toBeNull();
    expect(doc.querySelector(".drinkRowSide time")).toBeNull();
    const dietaryEvidence = doc.querySelector(".drinkServing");
    if (label === "withdrawn") {
      expect(dietaryEvidence).toBeNull();
    } else {
      expect(dietaryEvidence?.textContent).toContain("vegetarian");
      expect(dietaryEvidence?.textContent).not.toContain("vegan");
      expect(dietaryEvidence?.querySelector("a")?.getAttribute("href")).toBe("https://example.com/menu");
      expect(dietaryEvidence?.querySelector("time")?.getAttribute("datetime")).toBe("2026-10-13T12:00:00.000Z");
    }
    const calories = doc.querySelector(".foodCalories");
    expect(calories?.textContent).toContain("0 kcal on the menu");
    expect(calories?.querySelector("a")?.textContent).toBe("Menu publisher");
    expect(calories?.querySelector("a")?.getAttribute("href")).toBe("https://example.com/menu");
    expect(calories?.querySelector("time")?.getAttribute("datetime")).toBe("2026-10-13T12:00:00.000Z");
    expect(doc.body.textContent).not.toContain("Untrusted input");
  });
  it("shows the price without its publisher, link or observation day", () => {
    const html = renderFood();
    const doc = new DOMParser().parseFromString(html, "text/html");
    expect(doc.querySelector(".drinkPrice")?.textContent).toBe("£12.50");
    expect(doc.querySelector("a, time")).toBeNull();
    expect(doc.body.textContent).not.toContain("Young's official menu");
  });

  it("does not present a demo menu as a dated publisher snapshot", () => {
    const html = renderFood({ provenance: { source: "seed", licence: "demo", observedAt: "2026-07-11T12:00:00Z" }, source: undefined });
    expect(html).toContain("Demo");
    expect(html).not.toContain("<time");
    expect(html).not.toContain("Records from");
  });
});
