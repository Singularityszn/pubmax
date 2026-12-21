import { describe, expect, it } from "vitest";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { readHarvestOverlayPrices } from "@/lib/harvestOverlayPrices.server";
import { curatedVenuePriceUpdatesFor } from "@/lib/curatedVenuePriceUpdates.server";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { drinkSubtypeFromText } from "@/lib/drinkSubtypes";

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

  it("keeps the original snapshot, cups and distinct servings for The Rochester Castle", async () => {
    const venueId = "venue-1dyrfr0";
    const { rows } = await ukPriceBundleRowsFor(venueId);
    const pints = rows.filter(r => r.drinkLabel === "Guinness" && r.servingSize === "Pint" && r.lane === "listing-site");
    expect(pints).toHaveLength(1);
    expect(pints[0]).toMatchObject({
      priceGbp: 3.8, observedAt: "2026-12-01T12:30:05.895Z", publisher: "Guinness Index",
    });
    const updates = await curatedVenuePriceUpdatesFor({ id: venueId, prices: [] });
    for (const [drinkName, servingSize, priceGbp] of [
      ["Guinness", "Half pint", 1.90], ["Bud Light", "Pint", 1.99],
      ["Coffee", "Cup - free refills", 1.49],
    ]) {
      expect(updates?.drink).toContainEqual(expect.objectContaining({ drinkName, servingSize, priceGbp }));
    }
    expect(updates?.drink.filter(r => r.drinkName === "Flävar strawberry & lime")
      .map(r => r.servingSize).sort()).toEqual(["Double", "Single"]);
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
      drinkLabel: "Sharp's Doom Bar", priceGbp: 3.15,
    });
    expect(runtimeBundlePricesForCategory(stout, "beer").listed).toBeNull();
    const { drinkMenu } = await readHarvestOverlayPrices(id);
    expect(drinkMenu).toContainEqual(expect.objectContaining({ name: "Guinness", servingSize: "Pint", priceGbp: 3.99 }));
    expect(drinkMenu?.filter(r => r.name === "Sharp's Doom Bar" && r.servingSize === "Pint")).toHaveLength(1);
  });

  it("shows the historical Wates House Guinness without retiring the £1.99 Bud Light", async () => {
    const id = "venue-uk-n285197198";
    const { rows } = await ukPriceBundleRowsFor(id);
    expect(rows.find(r => r.publisher === "Guinness Index")).toMatchObject({
      drinkLabel: "Guinness", priceGbp: 4.25, servingSize: "Pint", menuOnly: true,
      observedAt: "2026-08-01T11:31:03.346Z",
    });
    expect(runtimeBundlePricesForCategory(rows, "beer").listed).toMatchObject({ drinkLabel: "Bud Light", priceGbp: 1.99 });
    const { drinkMenu } = await readHarvestOverlayPrices(id);
    expect(drinkMenu).toContainEqual(expect.objectContaining({ name: "Guinness", priceGbp: 4.25, servingSize: "Pint" }));
  });

  it("recognises the named ales in cheap-ale comparisons", () => {
    for (const label of ["Greene King Ruddles Best", "Worthington's Creamflow", "Belhaven 80 Shilling", "Windsor & Eton - Guardsman"]) {
      expect(["beer-ale", "beer-bitter"], label).toContain(drinkSubtypeFromText(label)?.id);
    }
  });
});
