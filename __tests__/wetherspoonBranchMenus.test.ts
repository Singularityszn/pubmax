import { describe, expect, it } from "vitest";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { readHarvestOverlayPrices } from "@/lib/harvestOverlayPrices.server";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";

describe("published Wetherspoon branch menus", () => {
  it("keeps the Forum's full £1.39 pint visible alongside the later single-brand check", async () => {
    const { rows } = await ukPriceBundleRowsFor("venue-uk-n929406324");
    const pint = rows.find(row => row.drinkLabel === "Greene King Ruddles Best" && row.servingSize === "Pint");
    expect(pint).toMatchObject({
      priceGbp: 1.39, sourceUrl: "https://chneau.github.io/spooners/?venue=834",
      observedAt: expect.stringMatching(/^2026-11-19/),
    });
    const price = runtimeBundlePricesForCategory(rows, "beer").listed;
    expect(price).toMatchObject({ drinkLabel: "Greene King Ruddles Best", priceGbp: 1.39, servingSize: "Pint" });
    const menu = await readHarvestOverlayPrices("venue-uk-n929406324");
    expect(menu.drinkMenu).toContainEqual(expect.objectContaining({
      name: "Greene King Ruddles Best", priceGbp: 1.39, servingSize: "Pint",
    }));
  });

  it("keeps later pint updates with the menu, supersedes duplicates and leaves older menus behind", async () => {
    const { rows } = await ukPriceBundleRowsFor("venue-uk-n929406324");
    const pint = rows.find(r => r.publisher === "Spooners" && r.drinkLabel === "Greene King Ruddles Best" && r.servingSize === "Pint")!;
    const stout = rows.find(r => r.publisher === "Guinness Index")!;
    const old = { ...pint, observedAt: "2026-09-05", drinkLabel: "Old Ale", priceGbp: 1.20 };
    const later = { ...pint, publisher: "PubWatch UK", sourceUrl: "https://pubwatchuk.co.uk/venue", observedAt: "2026-12-08", priceGbp: 4.45 };
    for (const batch of [[pint, stout, old], [old, stout, pint]]) {
      expect(runtimeBundlePricesForCategory(batch, "beer").listed?.priceGbp).toBe(1.39);
      expect(runtimeBundlePricesForCategory([...batch, later], "beer").listed?.priceGbp).toBe(3.50);
      expect(runtimeBundlePricesForCategory([...batch, later, { ...later, priceGbp: 1 }], "beer").listed?.priceGbp).toBe(3.50);
      const newMenu = { ...pint, observedAt: "2026-12-12", drinkLabel: "New Ale", priceGbp: 4.25 };
      expect(runtimeBundlePricesForCategory([newMenu, ...batch], "beer").listed?.priceGbp).toBe(4.25);
    }
  });

  it("keeps separate servings missing from a rotating cask board off the map price", async () => {
    const id = "venue-uk-w175596035";
    const { rows } = await ukPriceBundleRowsFor(id);
    const stout = rows.filter(r => r.drinkLabel === "Guinness");
    expect(stout).toHaveLength(2);
    expect(stout).toEqual(expect.arrayContaining([
      expect.objectContaining({ servingSize: "Pint", publisher: "Guinness Index", priceGbp: 3.99, menuOnly: true }),
      expect.objectContaining({ servingSize: "Half pint", publisher: "Spooners", priceGbp: 2, menuOnly: true }),
    ]));
    const board = rows.filter(r => r.standing === "listed" && r.category === "beer" && !r.menuOnly);
    expect(board.every(r => r.publisher === "realalefinder.com")).toBe(true);
    expect(runtimeBundlePricesForCategory(rows, "beer").listed).toMatchObject({
      drinkLabel: "Greene King Ruddles Best", priceGbp: 1.99, servingSize: "Pint",
    });
    expect(runtimeBundlePricesForCategory(stout, "beer").listed).toBeNull();
    const { drinkMenu } = await readHarvestOverlayPrices(id);
    expect(drinkMenu).toContainEqual(expect.objectContaining({ name: "Guinness", servingSize: "Pint", priceGbp: 3.99 }));
    expect(drinkMenu?.filter(r => r.name === "Sharp's Doom Bar" && r.servingSize === "Pint"))
      .toEqual([expect.objectContaining({ priceGbp: 3.15 })]);
  });
});
