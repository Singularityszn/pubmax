import "server-only";

import { costProducts } from "@/lib/pubCosts";
import { costsNotReady, pubCostsStore } from "@/lib/pubCostsStore";
import {
  cleanStockMove, handStockMove, STOCK_LINES_MAX, STOCK_MOVES_SHOWN, stockLinesFromCosts,
  type BusinessStock, type StockLine, type StockLineInput, type StockMove, type StockMoveRecord,
} from "@/lib/pubStock";
import type { PubWriter } from "@/lib/pubStaffStore";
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
    if (stockNotReady(error)) return { ready: false, record: false, lines: [], fromInvoices: 0 };
    throw error;
  }
  const [record, fresh] = await Promise.all([hasRecord(), linesFromInvoices(venueId, lines)]);
  return { ready: true, record, lines, fromInvoices: fresh.length };
}

/** True once the record of moves can be read. It asks for the moves of no line, so it reads nothing of any pub. */
async function hasRecord(): Promise<boolean> {
  try {
    await pubStockStore().moves("00000000-0000-0000-0000-000000000000", 1);
    return true;
  } catch (error) {
    if (stockNotReady(error)) return false;
    throw error;
  }
}

/** Starts the list from the pub's confirmed invoice lines and answers how many it added. */
export async function addStockFromInvoices(venueId: string, accountId: string): Promise<number> {
  const fresh = await linesFromInvoices(venueId, await pubStockStore().read(venueId));
  return fresh.length > 0 ? pubStockStore().add(venueId, accountId, fresh) : 0;
}

/**
 * Books moves on the pub's record of stock changes, one for each listed line
 * its stock list holds. A move names its product by `lineKey` (the key a
 * recipe uses). A move for a product that is not on the list is left out. The answer is how many of the moves the pub holds, booked now or on an
 * earlier try, so a repeat answers what the first try answered.
 *
 * EVERY MOVE CARRIES A `key` THAT NAMES THE ATTEMPT: 8 to 120 letters, digits
 * and `:._-`. A line books one move for a key. Make the key once, from the
 * thing that caused the move, and send it on every retry. A delivery from
 * a supplier order uses `order:<order id>` and names that order in `orderId`.
 *
 * A TAB'S STOCK DOES NOT COME THROUGH HERE. Migration 0347 books it inside
 * the tab change (lib/pubTabsStore.ts), under a key that starts
 * `tab:<tab id>:<tab line>:`: a `sale` below zero for a round that goes on,
 * and a `sale` above zero for a drink that comes off.
 *
 * ONE STOCK LINE BOOKS ONE MOVE FOR EACH KEY. Two moves with one key for one
 * stock line book only the first.
 *
 * THROWS on a move that is not valid, and before migration 0344 with an error
 * that `stockNotReady` knows.
 */
export async function appendStockMoves(venueId: string, accountId: string, moves: readonly StockMove[]): Promise<number> {
  const clean = moves.map((move) => cleanStockMove(move));
  if (clean.includes(null)) throw new RangeError("A stock move is not valid.");
  return clean.length > 0 ? pubStockStore().move(venueId, accountId, clean as StockMove[]) : 0;
}

async function lineOf(venueId: string, lineId: string): Promise<StockLine | undefined> {
  return (await pubStockStore().read(venueId)).find((row) => row.id === lineId);
}

/**
 * A delivery or waste the pub records by hand for one line. `key` is the product and pack the screen showed: a line
 * that is another product or pack now is "missing", as for a count, and nothing is booked. The same attempt key sent
 * again answers the same and books nothing more. The answer to a saved move is the line as it is now.
 */
export async function recordStockMove(venueId: string, accountId: string, lineId: string, key: string, raw: unknown): Promise<{ line: StockLine | null } | "missing" | "invalid"> {
  const move = handStockMove({ id: lineId, lineKey: key }, raw);
  if (!move) return "invalid";
  return (await appendStockMoves(venueId, accountId, [move])) === 1 ? { line: (await lineOf(venueId, lineId)) ?? null } : "missing";
}

/**
 * Saves a count. `key` is the product and pack the screen counted: a line that is another product or pack now is
 * "missing". `seen` is the newest move the screen read for the line: when the line has moved since by anything but a
 * sale, nothing is saved and the line as it is now comes back as `stale`. The store's "counted" answers only a caller that asks for a
 * first count, as the sheet import does. It also saved nothing, so it reads here as `stale` too.
 *
 * `attempt` is the key of this attempt. The line books a count once for each key: the same key sent again saves
 * nothing and answers the line, as a count that saved does. So `stale` always means that nothing was saved. Before
 * migration 0344 no key is held, and a count sent again is saved again (see the store).
 *
 * EVERY ANSWER BUT "missing" HOLDS THE LINE AS IT IS NOW, read after the write. The screen shows that line and
 * works nothing out itself. The line is null only when it left the list in that moment.
 */
export async function countStockLine(
  venueId: string, accountId: PubWriter, lineId: string, key: string, countTenths: number, seen?: number, attempt?: string,
): Promise<{ line: StockLine | null } | "missing" | { stale: StockLine | null }> {
  const outcome = await pubStockStore().count(venueId, accountId, lineId, key, countTenths, { seen, attempt });
  if (outcome === "missing") return outcome;
  const line = (await lineOf(venueId, lineId)) ?? null;
  return outcome === "stale" || outcome === "counted" ? { stale: line } : { line };
}

/** One line's newest moves, or null when the pub holds no such line. Before migration 0344 they read as not ready. */
export async function readStockMoves(venueId: string, lineId: string): Promise<{ ready: boolean; moves: StockMoveRecord[] } | null> {
  if (!(await lineOf(venueId, lineId))) return null;
  try {
    return { ready: true, moves: await pubStockStore().moves(lineId, STOCK_MOVES_SHOWN) };
  } catch (error) {
    if (stockNotReady(error)) return { ready: false, moves: [] };
    throw error;
  }
}
