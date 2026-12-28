// BROWSER-SAFE LEAF. What the drinks that go on a tab take out of the pub's stock.
//
// STOCK LEAVES WHEN THE DRINK GOES ON THE TAB, in the same database transaction
// as the tab change (migration 0347). This file works out the figures for the
// drinks one change ADDS. What comes back when a drink leaves a tab is never
// worked out from a recipe: it is read from what that tab line booked.
//
// A SALE IS NEVER GUESSED. A drink takes stock only through what the pub wrote
// down: its ingredients, or the one product it is poured from. A drink with
// neither takes nothing.
//
// A SALE IS THE POUR ALONE. The draught loss the profit uses is not in it:
// waste is what the pub records by hand or what its next count shows.

import type { SpiritMeasureMl } from "@/lib/packMaths";
import { drinkRecipe, packsPoured, type DrinkCostLink, type DrinkSpec } from "@/lib/pubCosts";
import type { TabLine } from "@/lib/pubTabs";

/** How the pub pours its drinks: the same recipes its profit is worked out from. */
export type PubRecipes = {
  links: readonly DrinkCostLink[];
  specs: readonly DrinkSpec[];
  spiritMeasureMl: SpiritMeasureMl;
};

/**
 * What the drinks added to one tab line take from one product. `field` and `unitPence` name the tab line.
 * `micro` is millionths of a tenth of a pack: a whole number, so many small rounds add up to exactly one large one.
 */
export type TabPour = { field: string; unitPence: number; product: string; micro: number };

/** A tab line that holds more or fewer drinks after a change. A tab tells its lines apart by the drink and its price. */
export type TabLineChange = { field: string; unitPence: number; was: number; now: number };

const MICRO_IN_A_PACK = 10_000_000;

function drinksByLine(lines: readonly TabLine[]): Map<string, { field: string; unitPence: number; drinks: number }> {
  const held = new Map<string, { field: string; unitPence: number; drinks: number }>();
  for (const { field, unitPence, quantity } of lines) {
    const key = `${field}\u001f${unitPence}`;
    held.set(key, { field, unitPence, drinks: quantity + (held.get(key)?.drinks ?? 0) });
  }
  return held;
}

/** The lines whose number of drinks a change moved. A line that left has `now` 0, and a new line has `was` 0. */
export function tabLineChanges(before: readonly TabLine[], after: readonly TabLine[]): TabLineChange[] {
  const was = drinksByLine(before);
  const now = drinksByLine(after);
  return [...new Set([...was.keys(), ...now.keys()])]
    .map((key) => ({ field: (was.get(key) ?? now.get(key))!.field, unitPence: (was.get(key) ?? now.get(key))!.unitPence, was: was.get(key)?.drinks ?? 0, now: now.get(key)?.drinks ?? 0 }))
    .filter((line) => line.was !== line.now);
}

/**
 * What the drinks a change adds take from stock, by the pub's recipes as they are now. One drink's share of a pack is
 * rounded once, to a millionth of a tenth, and then counted for each drink. So 200 rounds of one pint and one round
 * of 200 pints take the same.
 */
export function tabPours(changes: readonly TabLineChange[], recipes: PubRecipes): TabPour[] {
  return changes.filter((line) => line.now > line.was).flatMap(({ field, unitPence, was, now }) =>
    packsPoured(drinkRecipe(field, recipes.links, recipes.specs, recipes.spiritMeasureMl)).flatMap(({ productKey, packs }) => {
      const micro = Math.round(packs * MICRO_IN_A_PACK) * (now - was);
      return micro > 0 ? [{ field, unitPence, product: productKey, micro }] : [];
    }));
}
