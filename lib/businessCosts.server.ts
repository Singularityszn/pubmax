import "server-only";

import { readBusinessPrices } from "@/lib/businessPrices.server";
import { currencyForVenueId } from "@/lib/formatGbp";
import { DEFAULT_DRAUGHT_LOSS_PERCENT } from "@/lib/packMaths";
import { costedDrinks, costLineKey, costProducts, SPIRIT_MEASURE_ML, type BusinessCosts, type CostLineInput } from "@/lib/pubCosts";
import { costsNotReady, pubCostsStore } from "@/lib/pubCostsStore";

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

/**
 * Adds the lines the pub does not hold yet, and answers how many that was: the same invoice sent twice is one invoice.
 * Null when they would take the pub past COST_LINES_HELD_MAX. It adds none of them then.
 * `keyOf` says when two lines are one line. A sheet names the supplier of each row, so it passes a key that holds it.
 */
export async function addCostLines(venueId: string, accountId: string, lines: readonly CostLineInput[], keyOf: (line: CostLineInput) => string = costLineKey): Promise<number | null> {
  const held = new Set((await pubCostsStore().read(venueId)).lines.map(keyOf));
  const fresh = lines.filter((line) => !held.has(keyOf(line)));
  return fresh.length > 0 && !(await pubCostsStore().addLines(venueId, accountId, fresh)) ? null : fresh.length;
}
