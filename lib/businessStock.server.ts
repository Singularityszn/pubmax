import "server-only";

import { costProducts } from "@/lib/pubCosts";
import { costsNotReady, pubCostsStore } from "@/lib/pubCostsStore";
import {
  cleanStockMove, handStockMove, STOCK_LINES_MAX, STOCK_MOVES_SHOWN, stockLineKey, stockLinesFromCosts,
  type BusinessStock, type StockLine, type StockLineInput, type StockMove, type StockMoveRecord,
} from "@/lib/pubStock";
import { pubStockStore, stockNotReady } from "@/lib/pubStockStore";

/** The invoice products the list does not hold yet. A pub with no cost tables has none. */
async function linesFromInvoices(venueId: string, held: readonly StockLine[]): Promise<StockLineInput[]> {
  const costs = await pubCostsStore().read(venueId).catch((error: unknown) => {
    if (costsNotReady(error)) return null;
    throw error;
  });
  return costs ? stockLinesFromCosts(costProducts(costs.lines), held).slice(0, STOCK_LINES_MAX - held.length) : [];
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

/**
 * Adds moves to the pub's record of stock changes, one for each listed line
 * its stock list holds, and answers how many it added. A move for a product
 * that is not on the list is left out. THROWS on a move that is not valid, and
 * before migration 0340 with an error that `stockNotReady` knows.
 */
export async function appendStockMoves(venueId: string, accountId: string, moves: readonly StockMove[]): Promise<number> {
  const clean = moves.map((move) => cleanStockMove(move));
  if (clean.includes(null)) throw new RangeError("A stock move is not valid.");
  return clean.length > 0 ? pubStockStore().move(venueId, accountId, clean as StockMove[]) : 0;
}

async function lineKeyOf(venueId: string, lineId: string): Promise<string | null> {
  const line = (await pubStockStore().read(venueId)).find((row) => row.id === lineId);
  return line ? stockLineKey(line.name, line.pack) : null;
}

/** A delivery or waste the pub records by hand for one line. */
export async function recordStockMove(venueId: string, accountId: string, lineId: string, raw: unknown): Promise<"saved" | "missing" | "invalid"> {
  const key = await lineKeyOf(venueId, lineId);
  if (!key) return "missing";
  const move = handStockMove(key, raw);
  if (!move) return "invalid";
  return (await appendStockMoves(venueId, accountId, [move])) === 1 ? "saved" : "missing";
}

/** One line's newest moves, or null when the pub holds no such line. Before migration 0340 they read as not ready. */
export async function readStockMoves(venueId: string, lineId: string): Promise<{ ready: boolean; moves: StockMoveRecord[] } | null> {
  const key = await lineKeyOf(venueId, lineId);
  if (!key) return null;
  try {
    return { ready: true, moves: await pubStockStore().moves(venueId, key, STOCK_MOVES_SHOWN) };
  } catch (error) {
    if (stockNotReady(error)) return { ready: false, moves: [] };
    throw error;
  }
}
