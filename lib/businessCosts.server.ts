import "server-only";

import { readBusinessPrices } from "@/lib/businessPrices.server";
import { currencyForVenueId } from "@/lib/formatGbp";
import { DEFAULT_DRAUGHT_LOSS_PERCENT } from "@/lib/packMaths";
import { costedDrinks, costProducts, SPIRIT_MEASURE_ML, type BusinessCosts } from "@/lib/pubCosts";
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
