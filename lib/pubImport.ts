// BROWSER-SAFE LEAF. A pub's own sheet, read into stock lines or cost lines. Pure.
//
// PROPOSE THEN CONFIRM. Reading a sheet writes nothing. A row becomes a line
// only when every part of it reads. Any other row comes back with the reason
// and is never guessed.
//
// A COLUMN WITH NO FIELD IS DROPPED HERE. Only the fields below leave this
// module, so a sheet's column of customer names never reaches a store.

import { packFromWords } from "@/lib/packMaths";
import { cleanCostLine, invoiceDay, PACK_HINT, readTypedCostPence, type CostLineInput } from "@/lib/pubCosts";
import { cleanStockLine, readTypedTenths, stockLineKey, type StockLineInput } from "@/lib/pubStock";
import { readSheetText } from "@/lib/sheetText";
import { cleanText } from "@/lib/textClean";

export const IMPORT_TEXT_MAX = 200_000;
export const IMPORT_ROWS_MAX = 500;

/** The headings real sheets use for each field, most certain first. A heading is compared without case, punctuation or a trailing "ex VAT". */
const NAME = ["item", "item name", "product", "product name", "description", "name", "stock item", "drink", "brand"];
const SUPPLIER = ["supplier", "supplier name", "vendor", "wholesaler", "distributor", "brewery"];
const PACK = ["pack", "pack size", "case size", "case", "size", "unit size", "unit", "uom", "format"];
const FIELDS = {
  stock: {
    name: NAME,
    supplier: SUPPLIER,
    pack: PACK,
    par: ["par", "par level", "min", "minimum", "min stock", "min level", "min qty", "reorder level", "re order level", "target"],
    count: ["in stock", "stock", "qty", "quantity", "count", "on hand", "qty on hand", "stock on hand", "soh", "current stock", "closing stock", "stock level"],
    tied: ["tied", "landlord", "from landlord"],
  },
  costs: {
    name: NAME,
    supplier: SUPPLIER,
    pack: PACK,
    quantity: ["qty", "quantity", "cases", "packs", "units", "qty ordered", "ordered", "qty delivered", "delivered"],
    packCost: ["cost", "unit cost", "unit price", "cost price", "case cost", "case price", "pack cost", "pack price", "price each", "each", "net price", "net cost", "price"],
    total: ["net", "net total", "net amount", "net value", "line net", "goods", "total", "line total", "amount", "line value", "value", "extended price"],
    date: ["date", "invoice date", "delivery date", "order date", "delivered on", "invoiced", "tax point"],
  },
} as const;

export type ImportKind = keyof typeof FIELDS;
export const IMPORT_KINDS = Object.keys(FIELDS) as ImportKind[];
/** The column each field is read from, counted from 0, or null when the sheet has none. */
export type ImportMapping = Record<string, number | null>;
export type ImportProblem = { row: number; name: string; reason: string };
export type StockImportLine = StockLineInput & { countTenths: number | null };
export type SheetRead<Line> = {
  /** False when the first row is not a row of headings. */
  headed: boolean;
  /** The headings, or the first row's cells when there are none, so the caller can name each column. */
  columns: string[];
  mapping: ImportMapping;
  /** Fields a line needs that no column gives. No row is read until each has a column. */
  missing: string[];
  /** How many rows the sheet holds under its headings. Only the first IMPORT_ROWS_MAX are read. */
  rowCount: number;
  lines: (Line & { row: number })[];
  problems: ImportProblem[];
};
export type ImportSaved = { added: number; alreadyThere: number; refused: number };
/** What the import route answers. `saved` is null until the operator confirms. */
export type BusinessImport = SheetRead<StockImportLine | CostLineInput> & { kind: ImportKind; saved: ImportSaved | null };
/** What the caller knows that the sheet does not say: a corrected column, or one supplier or invoice date for every row. */
export type ImportAnswers = { mapping?: unknown; supplier?: unknown; date?: unknown };

const TIED: Record<string, boolean> = { "": false, no: false, n: false, false: false, yes: true, y: true, true: true, tied: true };
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const SHOWN_MAX = 40;

function headingKey(cell: string): string {
  return cell.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
    .replace(/\b(excl|exc|excluding)\b/, "ex").replace(/ (ex vat|gbp|eur)$/, "");
}

/** Beside a VAT column, a total that does not say net or ex VAT may hold the VAT, so it is never guessed as a cost. */
const VAT_COLUMN = /^(vat|tax)\b/;
const saysNet = (cell: string) => /\b(net|nett|goods|ex|exc|excl|excluding)\b/i.test(cell.replace(/[^a-z0-9]+/gi, " "));

/** "2.50" is 2.5 and "12.00" is 12. No other amount changes. */
const withoutEndZeros = (typed: string) => typed.replace(/^(\d+)\.0+$/, "$1").replace(/^(\d+\.\d*[1-9])0+$/, "$1");

/** A day as a sheet writes it, day first: 2026-12-31, 31/12/2026, 31.12.26 or 31 Dec 2026. Null when it is not one. */
export function readSheetDay(typed: string): string | null {
  const text = typed.trim().toLowerCase().replace(/[t ]\d{1,2}:\d{2}.*$/, "");
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  const numbered = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/.exec(text);
  const worded = /^(\d{1,2})(?:st|nd|rd|th)?[ /-]([a-z]{3,9})[ /,-]+(\d{4}|\d{2})$/.exec(text);
  const [day, month, year] = iso ? [iso[3]!, iso[2]!, iso[1]!]
    : numbered ? [numbered[1]!, numbered[2]!, numbered[3]!]
      : worded ? [worded[1]!, String(MONTHS.findIndex((name) => name.startsWith(worded[2]!)) + 1), worded[3]!] : [];
  if (!day || !month || !year || month === "0") return null;
  return `${year.length === 2 ? `20${year}` : year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

type Sheet = { headed: boolean; columns: string[]; mapping: ImportMapping; rows: { row: number; cells: string[] }[]; rowCount: number };

function openSheet(kind: ImportKind, text: string, asked: unknown): Sheet {
  const all = readSheetText(text).map((cells, at) => ({ row: at + 1, cells })).filter((row) => row.cells.length > 0);
  const first = all[0]?.cells ?? [];
  const keys = first.map(headingKey);
  const fields = Object.entries(FIELDS[kind]) as [string, readonly string[]][];
  const headed = fields.some(([, names]) => keys.some((key) => names.includes(key)));
  const width = Math.max(0, ...all.map((row) => row.cells.length));
  const chosen = (asked && typeof asked === "object" ? asked : {}) as Record<string, unknown>;
  const mapping: ImportMapping = {};
  const taken = new Set<number>();
  const besideVat = keys.some((key) => VAT_COLUMN.test(key));
  for (const [field] of fields) {
    const column = chosen[field];
    if (column === null) mapping[field] = null;
    else if (typeof column === "number" && Number.isInteger(column) && column >= 0 && column < width) {
      mapping[field] = column;
      taken.add(column);
    }
  }
  for (const [field, names] of fields) {
    if (field in mapping) continue;
    const open = (at: number) => !taken.has(at) && !(field === "total" && besideVat && !saysNet(first[at]!));
    const found = headed ? names.map((name) => keys.findIndex((key, at) => key === name && open(at))).find((at) => at !== -1) : undefined;
    mapping[field] = found ?? null;
    if (found !== undefined) taken.add(found);
  }
  const rows = headed ? all.slice(1) : all;
  return { headed, columns: first, mapping, rows: rows.slice(0, IMPORT_ROWS_MAX), rowCount: rows.length };
}

/** Reads each row with `line`, which answers the line or the reason the row gives none. */
function readRows<Line>(
  sheet: Sheet,
  needs: (string | false)[],
  line: (cell: (field: string) => string) => Line | string,
): SheetRead<Line> {
  const { headed, columns, mapping, rowCount } = sheet;
  const missing = needs.filter((field): field is string => Boolean(field));
  const read: SheetRead<Line> = { headed, columns, mapping, missing, rowCount, lines: [], problems: [] };
  if (missing.length > 0) return read;
  for (const { row, cells } of sheet.rows) {
    const cell = (field: string) => cells[mapping[field] ?? -1] ?? "";
    const made = line(cell);
    if (typeof made === "string") read.problems.push({ row, name: cleanText(cell("name"), SHOWN_MAX), reason: made });
    else read.lines.push({ ...made, row });
  }
  return read;
}

const notA = (typed: string, what: string, how: string) => `"${cleanText(typed, SHOWN_MAX)}" is not ${what}. ${how}`;
const PACKS_HINT = "Write packs like 2 or 2.5.";

/** A stock list. Par starts at one pack when the sheet gives none, like a list started from invoices. A blank count is a line not counted yet. */
export function readStockSheet(text: string, answers: ImportAnswers = {}): SheetRead<StockImportLine> {
  const sheet = openSheet("stock", text, answers.mapping);
  const column = (field: string) => sheet.mapping[field] !== null;
  const supplierForAll = cleanText(answers.supplier, 80);
  const seen = new Set<string>();
  return readRows(sheet, [!column("name") && "name", !column("supplier") && !supplierForAll && "supplier", !column("pack") && "pack"], (cell) => {
    const par = cell("par");
    const count = cell("count");
    const parTenths = par ? readTypedTenths(withoutEndZeros(par)) : 10;
    const countTenths = count ? readTypedTenths(withoutEndZeros(count)) : null;
    const tied = TIED[cell("tied").toLowerCase()];
    if (!cell("name")) return "This row has no name.";
    if (!cell("pack")) return "This row has no pack.";
    if (!cell("supplier") && !supplierForAll) return "This row has no supplier.";
    if (!parTenths) return notA(par, "a par", PACKS_HINT);
    if (count && countTenths === null) return notA(count, "a count", PACKS_HINT);
    if (tied === undefined) return "Write yes or no under tied.";
    const clean = cleanStockLine({ name: cell("name"), supplier: cell("supplier") || supplierForAll, pack: cell("pack"), parTenths, tied });
    if (!clean) return "We could not read this row.";
    const key = stockLineKey(clean.name, clean.pack);
    if (seen.has(key)) return "This is on your sheet twice.";
    seen.add(key);
    return { ...clean, countTenths };
  });
}

/**
 * Supplier costs. A line total is used as it is. A cost for one pack is
 * multiplied by the quantity, and is one pack when the sheet has no quantity.
 * A cost is without VAT: a heading that says VAT is inside is never read as
 * one, and neither is a bare "Total" on a sheet with a VAT column.
 */
export function readCostSheet(text: string, today: string, answers: ImportAnswers = {}): SheetRead<CostLineInput> {
  const sheet = openSheet("costs", text, answers.mapping);
  const column = (field: string) => sheet.mapping[field] !== null;
  const supplierForAll = cleanText(answers.supplier, 80);
  const dayForAll = typeof answers.date === "string" ? invoiceDay(answers.date, today) : null;
  const needs = [
    !column("name") && "name", !column("supplier") && !supplierForAll && "supplier", !column("pack") && "pack",
    !column("packCost") && !column("total") && "packCost", !column("packCost") && column("total") && !column("quantity") && "quantity",
    !column("date") && !dayForAll && "date",
  ];
  return readRows(sheet, needs, (cell) => {
    const [typedQuantity, typedTotal, typedCost, typedDay] = [cell("quantity"), cell("total"), cell("packCost"), cell("date")];
    if (!cell("name")) return "This row has no name.";
    if (!cell("supplier") && !supplierForAll) return "This row has no supplier.";
    if (!packFromWords(cell("pack"))) return PACK_HINT;
    const quantity = typedQuantity ? (/^[1-9]\d{0,2}$/.test(withoutEndZeros(typedQuantity)) ? Number(withoutEndZeros(typedQuantity)) : null) : typedTotal ? null : 1;
    if (quantity === null) return typedQuantity ? notA(typedQuantity, "a quantity", "Write whole packs, like 3.") : "This row has no quantity.";
    const typed = typedTotal || typedCost;
    const pence = readTypedCostPence(typed);
    if (pence === null) return typed ? notA(typed, "a cost", "Write it without VAT, like 142.50.") : "This row has no cost.";
    const invoiceDate = typedDay ? invoiceDay(readSheetDay(typedDay), today) : dayForAll;
    if (!invoiceDate) return typedDay ? notA(typedDay, "a day up to today", "Write it like 31/12/2026.") : "This row has no date.";
    const costPence = typedTotal ? pence : pence * quantity;
    return cleanCostLine({ supplier: cell("supplier") || supplierForAll, product: cell("name"), pack: cell("pack"), quantity, costPence, invoiceDate }, today)
      ?? "We could not read this row.";
  });
}
