import { tradingDayOn } from "@/lib/dayBook";
import { currencySymbol, type PriceCurrency } from "@/lib/formatGbp";
import { IMPORT_ROWS_MAX, IMPORT_TEXT_MAX, NOT_A_SHEET } from "@/lib/pubImport";
import { isSheetText, readSheetRows } from "@/lib/sheetText";

type TillSale = { sold: number; gross: number; refunds: number };
type TillRow = TillSale & { item: string };
export type TillSheet = { day: string; rows: TillRow[] };
export type TillLine = TillSale & { field: string; fromTabs: number; unverified?: number; cost: number | null };
export type TillReport = {
  day: string; lines: TillLine[]; gross: number; refunds: number; cost: number | null; fromTabs: number;
};
export type TillPreview = {
  kind: "till"; stamp: string; report: TillReport; saved: boolean;
  questions: { key: string; field: string; ingredient: string; quantity: number; choice: number | null }[];
  stock: { name: string; pack: string; packs: number; skip: string | null }[];
};
export type DrinksProfit = {
  day: string; source: "till" | "tabs"; gross: number; refunds: number; net: number; cost: number | null;
  grossProfit: number | null; waste: number | null; afterWaste: number | null; missing: string[];
  differences: { name: string; pack: string; tenths: number }[];
  review: string[]; tabFields?: string[];
};

const COLUMNS = ["day", "item", "sold", "gross", "refunds"];
const FORMAT = "Use one column each for Day, Item, Sold, Gross and Refunds.";
function money(raw: string, currency: PriceCurrency): number | null {
  const figure = raw.startsWith(currencySymbol(currency)) ? raw.slice(1).trim() : raw;
  return /^\d{1,7}(\.\d{1,2})?$/.test(figure) ? Math.round(Number(figure) * 100) : null;
}

/** One final item summary per day. Refunds are money returned, never a pour put back in a bottle. */
export function readTill(text: string, currency: PriceCurrency): TillSheet | string {
  if (text.length > IMPORT_TEXT_MAX || !isSheetText(text)) return NOT_A_SHEET;
  const [head, ...body] = readSheetRows(text);
  if (!head || head.cells.length !== COLUMNS.length) return FORMAT;
  const fields = head.cells.map((cell) => cell.toLowerCase());
  const at = COLUMNS.map((column) => fields.indexOf(column));
  if (at.includes(-1)) return FORMAT;
  if (!body.length || body.length > IMPORT_ROWS_MAX) return `Use 1 to ${IMPORT_ROWS_MAX} items from one trading day.`;
  const rows: TillRow[] = [];
  const items = new Set<string>();
  let day = "";
  for (const { cells, row } of body) {
    const [date, item, quantity, sales, returned] = at.map((index) => cells[index] ?? "");
    if (cells.length !== at.length) return `Row ${row} needs five cells.`;
    const label = date?.replace(/^(\d{2})\/(\d{2})\/(\d{4})$/, "$3-$2-$1") ?? "";
    if (!day && (!tradingDayOn(label) || label < "2000-01-01")) return `Use a date like 2026-10-05 on row ${row}.`;
    if (day && day !== label) return "Bring in one trading day at a time.";
    day = label;
    if (!item || item.length > 100) return `Check the item on row ${row}.`;
    const key = item.toLowerCase().replace(/\s+/g, " ");
    if (items.has(key)) return `Row ${row} repeats an item. Use one total per item.`;
    items.add(key);
    const gross = money(sales ?? "", currency);
    const refunds = money(returned ?? "", currency);
    if (!quantity || !/^\d{1,5}$/.test(quantity) || gross === null || refunds === null || (!Number(quantity) && (gross || !refunds))) {
      return `Check row ${row}. Use whole drinks and positive amounts, or 0. Put refunds in their own column.`;
    }
    rows.push({ item, sold: Number(quantity), gross, refunds });
  }
  return { day, rows };
}
