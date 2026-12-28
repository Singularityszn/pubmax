import { describe, expect, it } from "vitest";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { readHarvestOverlayPrices } from "@/lib/harvestOverlayPrices.server";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { addListingSiteRows } from "../scripts/build_uk_price_bundle.mjs";
import { beerBoardServings, ownReadingDays } from "../scripts/lib/ownReadings.mjs";

describe("published Wetherspoon branch menus", () => {
  it("keeps the Forum's £1.39 full pint on the branch menu and map", async () => {
    const { rows } = await ukPriceBundleRowsFor("venue-uk-n929406324");
    const pint = rows.find(row => row.drinkLabel === "Greene King Ruddles Best" && row.servingSize === "Pint");
    expect(pint).toMatchObject({
      priceGbp: 1.39, publisher: "Pintchecker", sourceUrl: "https://pintchecker.co.uk/venue/834",
      observedAt: "2026-12-27",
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
    // Replay the earlier publication order independently of later branch refreshes.
    const menu = rows.find(r => r.publisher === "Pintchecker" && r.drinkLabel === "Greene King Ruddles Best" && r.servingSize === "Pint")!;
    const pint = { ...menu, publisher: "Spooners", sourceUrl: "https://chneau.github.io/spooners/?venue=834", observedAt: "2026-11-19" };
    const stout = {
      ...rows.find(r => r.drinkLabel === "Guinness" && r.servingSize === "Pint")!,
      publisher: "Guinness Index", sourceUrl: "https://spoons.jackburgess.co.uk/", observedAt: "2026-12-01",
    };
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
    const id = "venue-bhm-fmsi4m";
    const { rows } = await ukPriceBundleRowsFor(id);
    const current = rows.filter(r => r.drinkLabel === "Guinness");
    expect(current).toHaveLength(2);
    expect(runtimeBundlePricesForCategory(current, "beer").listed?.priceGbp).toBe(5.17);
    expect(runtimeBundlePricesForCategory(rows, "beer").listed).toMatchObject({
      drinkLabel: "Greene King Ruddles Best", priceGbp: 2.20, servingSize: "Pint",
    });

    // Replay the branch before its full menu overtook the 26 December board.
    const board = rows.filter(r => r.category === "beer" && r.publisher === "realalefinder.com");
    const stout: UkPriceBundleRow[] = [];
    addListingSiteRows([{
      listing: { sourceId: "pintchecker-uk", publisher: "Pintchecker" },
      rows: current.map(row => ({ ...row, observedAt: "2026-12-25" })),
    }], {
      owners: new Map(), servedRefs: new Set(), baselineDays: ownReadingDays(board, new Map()),
      beerBoards: beerBoardServings(board, new Map()),
      report: { droppedRefusedHost: 0, droppedUnresolvedVenue: 0, droppedOlderThanOnRecord: 0 },
      push: row => stout.push(row),
    });
    expect(stout).toHaveLength(2);
    expect(stout).toEqual(expect.arrayContaining([
      expect.objectContaining({ servingSize: "Pint", publisher: "Pintchecker", priceGbp: 5.17, menuOnly: true }),
      expect.objectContaining({ servingSize: "Half pint", publisher: "Pintchecker", priceGbp: 2.59, menuOnly: true }),
    ]));
    expect(board.length).toBeGreaterThan(0);
    expect(board.every(r => r.standing === "listed" && !r.menuOnly)).toBe(true);
    expect(runtimeBundlePricesForCategory([...board, ...stout], "beer").listed).toMatchObject({
      drinkLabel: "Sharp's Doom Bar", priceGbp: 2.72, servingSize: "Pint",
    });
    expect(runtimeBundlePricesForCategory(stout, "beer").listed).toBeNull();
  });

  it("shows one price per named serving when the complete menu catches up with the board", async () => {
    const id = "venue-uk-w175596035";
    const { rows } = await ukPriceBundleRowsFor(id);
    const stout = rows.filter(r => r.drinkLabel === "Guinness");
    expect(stout).toHaveLength(2);
    expect(stout).toEqual(expect.arrayContaining([
      expect.objectContaining({ servingSize: "Pint", publisher: "Pintchecker", priceGbp: 3.99 }),
      expect.objectContaining({ servingSize: "Half pint", publisher: "Pintchecker", priceGbp: 2 }),
    ]));
    expect(runtimeBundlePricesForCategory(stout, "beer").listed?.priceGbp).toBe(3.99);
    expect(runtimeBundlePricesForCategory(rows, "beer").listed).toMatchObject({
      drinkLabel: "Bud Light", priceGbp: 1.99, servingSize: "Pint",
    });
    const { drinkMenu } = await readHarvestOverlayPrices(id);
    expect(drinkMenu).toContainEqual(expect.objectContaining({ name: "Guinness", servingSize: "Pint", priceGbp: 3.99 }));
    expect(drinkMenu?.filter(r => r.name === "Sharp's Doom Bar" && r.servingSize === "Pint"))
      .toEqual([expect.objectContaining({ priceGbp: 3.15 })]);
  });
});
