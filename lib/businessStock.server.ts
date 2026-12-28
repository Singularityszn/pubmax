import "server-only";

import { costProducts } from "@/lib/pubCosts";
import { costsNotReady, pubCostsStore } from "@/lib/pubCostsStore";
import { STOCK_LINES_MAX, stockLinesFromCosts, type BusinessStock, type StockLine, type StockLineInput } from "@/lib/pubStock";
import { pubStockStore, stockNotReady } from "@/lib/pubStockStore";

/** The invoice products the list does not hold yet. A pub with no cost tables has none. */
async function linesFromInvoices(venueId: string, held: readonly StockLine[]): Promise<StockLineInput[]> {
  const costs = await pubCostsStore().read(venueId).catch((error: unknown) => {
    if (costsNotReady(error)) return null;
    throw error;
  });
  return costs && held.length < STOCK_LINES_MAX ? stockLinesFromCosts(costProducts(costs.lines), held).slice(0, STOCK_LINES_MAX - held.length) : [];
}

/** The pub's stock list. THROWS when it cannot be read, except before migration 0333, which reads as not ready. */
export async function readBusinessStock(venueId: string): Promise<BusinessStock> {
  let lines: StockLine[];
  try {
    lines = await pubStockStore().read(venueId);
  } catch (error) {
    if (stockNotReady(error)) return { ready: false, lines: [], fromInvoices: 0 };
    throw error;
  }
  return { ready: true, lines, fromInvoices: (await linesFromInvoices(venueId, lines)).length };
}

/** Starts the list from the pub's confirmed invoice lines and answers how many it added. */
export async function addStockFromInvoices(venueId: string, accountId: string): Promise<number> {
  const fresh = await linesFromInvoices(venueId, await pubStockStore().read(venueId));
  return fresh.length > 0 ? pubStockStore().add(venueId, accountId, fresh) : 0;
}
