// Everything a pub holds with us, for the pub to take away. Each list is one
// sheet, and each sheet is one CSV file. Only a route that has checked the
// caller runs the pub calls this.
//
// The stock list's and the costs' headings are ones lib/pubImport.ts reads, so
// a file a pub takes out goes back in as the same list. A STOCK LIST GOES BACK
// IN AS WHAT THE PUB HOLDS NOW ("In stock now"), counted the day it comes in.
// "Last count" and "Counted on" are the pub's record and do not go back in,
// and neither does the stock history: a change is booked where it happens.

import "server-only";

import { londonDayKey } from "@/lib/londonHour";
import { costsNotReady, pubCostsStore } from "@/lib/pubCostsStore";
import { formatTenths, type StockMoveKind } from "@/lib/pubStock";
import { pubStockStore, stockNotReady } from "@/lib/pubStockStore";
import { sheetCsv } from "@/lib/sheetText";

/** The newest changes of one line that the history holds: what one read of the store gives. */
const HISTORY_MOVES_MAX = 1000;
const LINES_AT_ONCE = 10;
const MOVE_WORD: Record<StockMoveKind, string> = { count: "Count", delivery: "Delivery", waste: "Waste", sale: "Sale", correction: "Correction" };
const londonMinute = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/London", dateStyle: "short", timeStyle: "short" });
/** Packs, to the part of a tenth that a sale may be. No sign: the column says which way the stock went. */
const packsMoved = (tenths: number) => String(Math.round(Math.abs(tenths) * 1000) / 10000);

type ExportSheet = { title: string; headings: readonly string[]; rows(venueId: string): Promise<string[][]> };

/** A list whose table is not there yet is an empty sheet. Any other fault throws. */
async function orNone<T>(read: Promise<T[]>, notReady: (error: unknown) => boolean): Promise<T[]> {
  return read.catch((error: unknown) => {
    if (notReady(error)) return [];
    throw error;
  });
}

/** THE LIST OF SHEETS. A new list a pub holds is one entry here. */
const EXPORT_SHEETS: Record<string, ExportSheet> = {
  stock: {
    title: "Stock list",
    headings: ["Item", "Supplier", "Pack", "Par", "In stock now", "Last count", "Counted on", "Tied"],
    rows: async (venueId) => (await orNone(pubStockStore().read(venueId), stockNotReady)).map((line) => [
      line.name, line.supplier, line.pack, formatTenths(line.parTenths),
      line.onHandTenths === null ? "" : formatTenths(line.onHandTenths), line.countTenths === null ? "" : formatTenths(line.countTenths),
      line.countedAt ? londonDayKey(Date.parse(line.countedAt)) : "", line.tied ? "Yes" : "No",
    ]),
  },
  costs: {
    title: "Supplier costs",
    headings: ["Date", "Supplier", "Product", "Pack", "Quantity", "Total ex VAT"],
    rows: async (venueId) => (await orNone(pubCostsStore().read(venueId).then((costs) => costs.lines), costsNotReady)).map((line) => [
      line.invoiceDate, line.supplier, line.product, line.pack, String(line.quantity), (line.costPence / 100).toFixed(2),
    ]),
  },
  history: {
    title: "Stock history",
    headings: ["When", "Item", "Supplier", "Pack", "Type", "Counted", "Added", "Taken away", "Order", "Note"],
    rows: async (venueId) => {
      const store = pubStockStore();
      const lines = await orNone(store.read(venueId), stockNotReady);
      const moves: { at: string; row: string[] }[] = [];
      for (let from = 0; from < lines.length; from += LINES_AT_ONCE) {
        const some = lines.slice(from, from + LINES_AT_ONCE);
        const read = await Promise.all(some.map((line) => orNone(store.moves(line.id, HISTORY_MOVES_MAX), stockNotReady)));
        some.forEach((line, at) => moves.push(...read[at]!.map((move) => ({
          at: move.at,
          row: [
            londonMinute.format(Date.parse(move.at)), line.name, line.supplier, line.pack, MOVE_WORD[move.kind],
            move.kind === "count" ? formatTenths(move.tenths) : "", move.kind !== "count" && move.tenths > 0 ? packsMoved(move.tenths) : "",
            move.kind !== "count" && move.tenths < 0 ? packsMoved(move.tenths) : "", move.orderId ?? "", move.note ?? "",
          ],
        }))));
      }
      // Newest first. A store read is newest first for each line, and a stable sort keeps that order inside one instant.
      return moves.sort((a, b) => b.at.localeCompare(a.at)).map((move) => move.row);
    },
  },
};

export const exportSheets = (): { name: string; title: string }[] =>
  Object.entries(EXPORT_SHEETS).map(([name, { title }]) => ({ name, title }));

/** One sheet as a CSV file, or null when there is no sheet of that name. THROWS when the list cannot be read. */
export async function exportSheetCsv(venueId: string, name: string): Promise<string | null> {
  const sheet = Object.hasOwn(EXPORT_SHEETS, name) ? EXPORT_SHEETS[name]! : null;
  return sheet ? sheetCsv([sheet.headings, ...await sheet.rows(venueId)]) : null;
}
