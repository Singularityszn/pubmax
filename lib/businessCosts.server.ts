import "server-only";

import { readBusinessPrices } from "@/lib/businessPrices.server";
import { currencyForVenueId } from "@/lib/formatGbp";
import { log } from "@/lib/log";
import { DEFAULT_DRAUGHT_LOSS_PERCENT } from "@/lib/packMaths";
import { costedDrinks, costProducts, productKey, SPIRIT_MEASURE_ML, type BusinessCosts, type CostLineInput } from "@/lib/pubCosts";
import { COST_LINES_HELD_MAX, costsNotReady, pubCostsStore } from "@/lib/pubCostsStore";

export const COST_LIST_FULL_LINE = `We keep ${COST_LINES_HELD_MAX} cost lines for a pub. Remove some first.`;

function sameLine(a: CostLineInput, b: CostLineInput): boolean {
  return a.invoiceDate === b.invoiceDate && a.costPence === b.costPence && a.quantity === b.quantity
    && productKey(a.product, a.pack) === productKey(b.product, b.pack);
}

/**
 * Adds the confirmed lines the pub does not hold yet and answers how many: the
 * same invoice sent twice is one invoice, and so is a line that is in `lines`
 * twice. Null when they would fill the pub's list, and then it adds none.
 *
 * TWO CONFIRMS AT ONCE each add a line the other has not seen, and the table
 * has no key that stops the second. So each reads the list again after its
 * write and removes every copy of its lines but the oldest. Both keep the same
 * copy, and only the one that wrote it counts it as added.
 */
export async function addCostLines(venueId: string, accountId: string, lines: readonly CostLineInput[]): Promise<number | null> {
  const store = pubCostsStore();
  const held = (await store.read(venueId)).lines;
  const fresh = lines.filter((line, at) => !held.some((row) => sameLine(row, line)) && lines.findIndex((other) => sameLine(other, line)) === at);
  if (fresh.length === 0) return 0;
  const mine = await store.addLines(venueId, accountId, fresh);
  if (mine === null) return null;
  try {
    const now = (await store.read(venueId)).lines;
    let added = 0;
    for (const line of fresh) {
      // A read gives the newest line first, so the last copy is the oldest.
      const copies = now.filter((row) => sameLine(row, line));
      const kept = copies.pop();
      if (kept && mine.includes(kept.id)) added += 1;
      await Promise.all(copies.map((copy) => store.removeLine(venueId, copy.id)));
    }
    return added;
  } catch (error) {
    // The lines are in the list. "That did not save" would be false, and would send the pub to save them again.
    log("error", "business.cost_copies_unchecked", { error: error instanceof Error ? error.message : String(error) });
    return mine.length;
  }
}

/** The pub's drinks with the cost and profit of each. THROWS when the prices or the costs cannot be read. */
export async function readBusinessCosts(venueId: string): Promise<BusinessCosts> {
  const [prices, costs] = await Promise.all([
    readBusinessPrices(venueId),
    pubCostsStore().read(venueId).catch((error: unknown) => {
      if (costsNotReady(error)) return null;
      throw error;
    }),
  ]);
  const currency = currencyForVenueId(venueId);
  if (!costs) {
    return { ready: false, specsReady: false, draughtLossPercent: DEFAULT_DRAUGHT_LOSS_PERCENT, spiritMeasureMl: SPIRIT_MEASURE_ML[currency], products: [], drinks: [] };
  }
  const products = costProducts(costs.lines);
  const spiritMeasureMl = costs.spiritMeasureMl ?? SPIRIT_MEASURE_ML[currency];
  return {
    ready: true,
    specsReady: costs.specs !== null,
    draughtLossPercent: costs.draughtLossPercent,
    spiritMeasureMl,
    products,
    drinks: costedDrinks(prices.drinks, costs.links, products, costs.draughtLossPercent, spiritMeasureMl, currency, costs.specs ?? []),
  };
}
