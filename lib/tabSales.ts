// BROWSER-SAFE LEAF. What a closed tab takes from the pub's stock.
//
// A SALE IS NEVER GUESSED. A drink takes stock only through what the pub wrote
// down: its ingredients, or the one product it is poured from. A drink with
// neither takes nothing.
//
// ONE MOVE FOR EACH PRODUCT OF A TAB. The stock record books one move for a key
// on a line (lib/businessStock.server.ts). So two drinks of one tab that pour
// the same product are one move with their sum. The key names the tab and
// nothing else, so every retry for the tab sends the same keys.

import type { SpiritMeasureMl } from "@/lib/packMaths";
import { drinkRecipe, packsPoured, type DrinkCostLink, type DrinkSpec } from "@/lib/pubCosts";
import { cleanStockMove, type StockMove } from "@/lib/pubStock";
import type { Tab } from "@/lib/pubTabs";

/** How the pub pours its drinks: the same figures its profit is worked out from. */
export type PubRecipes = {
  links: readonly DrinkCostLink[];
  specs: readonly DrinkSpec[];
  draughtLossPercent: number;
  spiritMeasureMl: SpiritMeasureMl;
};

/** The sale moves of one tab: the packs it poured of each product, in tenths, as the stock record rounds them. */
export function tabSaleMoves(tab: Pick<Tab, "id" | "lines">, recipes: PubRecipes): StockMove[] {
  const packs = new Map<string, number>();
  for (const line of tab.lines) {
    const recipe = drinkRecipe(line.field, recipes.links, recipes.specs, recipes.spiritMeasureMl);
    for (const pour of packsPoured(recipe, recipes.draughtLossPercent)) {
      packs.set(pour.productKey, (packs.get(pour.productKey) ?? 0) + pour.packs * line.quantity);
    }
  }
  // A sale too small for the record's three decimals is no move. One move the record would refuse must not stop the others.
  return [...packs].flatMap(([lineKey, sold]) => cleanStockMove({ lineKey, kind: "sale", tenths: -sold * 10, key: `tab:${tab.id}:sale` }) ?? []);
}
