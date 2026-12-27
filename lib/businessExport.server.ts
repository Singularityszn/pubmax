// Everything a pub holds with us, for the pub to take away. Each list is one
// sheet, and each sheet is one CSV file. Only a route that has checked the
// caller runs the pub calls this.
//
// A sheet's headings are ones lib/pubImport.ts reads, so a file a pub takes out
// goes back in as the same list. ONE COLUMN DOES NOT GO BACK IN: "Counted on"
// is the pub's record of when it counted. A count brought in from a sheet is
// dated the day it comes in, because that is the day we were told it.

import "server-only";

import { costsNotReady, pubCostsStore } from "@/lib/pubCostsStore";
import { formatTenths } from "@/lib/pubStock";
import { pubStockStore, stockNotReady } from "@/lib/pubStockStore";
import { sheetCsv } from "@/lib/sheetText";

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
    headings: ["Item", "Supplier", "Pack", "Par", "In stock", "Counted on", "Tied"],
    rows: async (venueId) => (await orNone(pubStockStore().read(venueId), stockNotReady)).map((line) => [
      line.name, line.supplier, line.pack, formatTenths(line.parTenths),
      line.countTenths === null ? "" : formatTenths(line.countTenths), line.countedAt?.slice(0, 10) ?? "", line.tied ? "Yes" : "No",
    ]),
  },
  costs: {
    title: "Supplier costs",
    headings: ["Date", "Supplier", "Product", "Pack", "Quantity", "Total ex VAT"],
    rows: async (venueId) => (await orNone(pubCostsStore().read(venueId).then((costs) => costs.lines), costsNotReady)).map((line) => [
      line.invoiceDate, line.supplier, line.product, line.pack, String(line.quantity), (line.costPence / 100).toFixed(2),
    ]),
  },
};

export const exportSheets = (): { name: string; title: string }[] =>
  Object.entries(EXPORT_SHEETS).map(([name, { title }]) => ({ name, title }));

/** One sheet as a CSV file, or null when there is no sheet of that name. THROWS when the list cannot be read. */
export async function exportSheetCsv(venueId: string, name: string): Promise<string | null> {
  const sheet = Object.hasOwn(EXPORT_SHEETS, name) ? EXPORT_SHEETS[name]! : null;
  return sheet ? sheetCsv([sheet.headings, ...await sheet.rows(venueId)]) : null;
}
