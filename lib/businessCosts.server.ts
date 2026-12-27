import "server-only";

import { readBusinessPrices } from "@/lib/businessPrices.server";
import { currencyForVenueId } from "@/lib/formatGbp";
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
 * same invoice sent twice is one invoice. Null when they would fill the pub's
 * list, and then it adds none.
 */
export async function addCostLines(venueId: string, accountId: string, lines: readonly CostLineInput[]): Promise<number | null> {
  const held = (await pubCostsStore().read(venueId)).lines;
  const fresh = lines.filter((line) => !held.some((row) => sameLine(row, line)));
  if (fresh.length > 0 && !(await pubCostsStore().addLines(venueId, accountId, fresh))) return null;
  return fresh.length;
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
