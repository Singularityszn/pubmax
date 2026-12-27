// BROWSER-SAFE LEAF. A pub's own sheet, read into stock lines or cost lines. Pure.
//
// PROPOSE THEN CONFIRM. Reading a sheet writes nothing. A row becomes a line
// only when every part of it reads. Any other row comes back with the reason
// and is never guessed.
//
// A COLUMN WITH NO FIELD IS DROPPED HERE. Only the fields below leave this
// module, so a sheet's column of customer names never reaches a store.
//
// A SHEET NEVER CHANGES A LINE THE PUB HOLDS. `againstList` says which lines
// are new, so the pub sees that before it saves.

import { packFromWords } from "@/lib/packMaths";
import { cleanCostLine, invoiceDay, PACK_HINT, readTypedCostPence, type CostLineInput } from "@/lib/pubCosts";
import { cleanStockLine, readTypedTenths, STOCK_LINES_MAX, stockLineKey, type StockLine, type StockLineInput } from "@/lib/pubStock";
import { readSheetText, SHEET_SEPARATORS } from "@/lib/sheetText";
import { cleanText } from "@/lib/textClean";

export const IMPORT_TEXT_MAX = 200_000;
export const IMPORT_ROWS_MAX = 500;
/** The answer to a sheet over IMPORT_TEXT_MAX, from the route and from the screen before it sends one. */
export const IMPORT_TOO_BIG = "That sheet is too big to read at once. Bring it in a part at a time.";
/** No part of a line is longer. A longer cell is refused before any pattern reads it. */
const CELL_MAX = 200;
const DAY_MAX = 40;
/** The headings are one of the first rows: a sheet may carry a title above them. */
const HEADING_ROWS = 5;

/**
 * The headings real sheets use for each field, most certain first. A heading is compared without case, punctuation or a trailing "ex VAT".
 * A NAME THAT MAY MEAN SOMETHING ELSE IS NOT HERE, so the pub names that column: a bare "Qty" on a stock sheet may be an order,
 * "Each" is one bottle of a case, and a bare "Price" may be what the pub charges.
 */
const NAME = ["item", "item name", "product", "product name", "description", "name", "stock item", "drink", "brand"];
const SUPPLIER = ["supplier", "supplier name", "vendor", "wholesaler", "distributor", "brewery"];
const PACK = ["pack", "pack size", "case size", "case", "size", "unit size", "unit", "uom", "format"];
const FIELDS = {
  stock: {
    name: NAME,
    supplier: SUPPLIER,
    pack: PACK,
    par: ["par", "par level", "min", "minimum", "min stock", "min level", "min qty", "reorder level", "re order level", "target"],
    count: ["in stock now", "in stock", "stock", "count", "on hand", "qty on hand", "stock on hand", "soh", "current stock", "closing stock", "stock level"],
    tied: ["tied", "landlord", "from landlord"],
  },
  costs: {
    name: NAME,
    supplier: SUPPLIER,
    pack: PACK,
    quantity: ["qty", "quantity", "cases", "packs", "units", "qty ordered", "ordered", "qty delivered", "delivered"],
    packCost: ["cost", "unit cost", "unit price", "cost price", "case cost", "case price", "pack cost", "pack price", "net price", "net cost"],
    total: ["net", "net total", "net amount", "net value", "line net", "goods", "total", "line total", "amount", "line value", "value", "extended price"],
    date: ["date", "invoice date", "delivery date", "order date", "delivered on", "invoiced", "tax point"],
  },
} as const;
/** Names read only under a heading that says the VAT is out: "Price ex VAT". */
const WHEN_NET: Record<string, readonly string[]> = { packCost: ["price"] };

export type ImportKind = keyof typeof FIELDS;
export const IMPORT_KINDS = Object.keys(FIELDS) as ImportKind[];
/** The column each field is read from, counted from 0, or null when the sheet has none. */
export type ImportMapping = Record<string, number | null>;
export type ImportProblem = { row: number; name: string; reason: string };
/** `parTyped` is false when the sheet gives no par and the line starts at one pack. */
export type StockImportLine = StockLineInput & { countTenths: number | null; parTyped: boolean };
/** How a line meets the pub's list. `countLands` is true when its count will be saved: on a new line, or on a held line with no count and no move. */
type StockLineMark = { onList: boolean; countLands: boolean };
/** `fits` is how many of the new lines the list still has room for. */
export type StockListFit = { fresh: number; held: number; counts: number; fits: number };
export type SheetRead<Line> = {
  /** False when none of the first rows is a row of headings. */
  headed: boolean;
  /** The headings, or the first row's cells when there are none, so the caller can name each column. */
  columns: string[];
  mapping: ImportMapping;
  /**
   * Fields a line needs that no column gives, and `dayOrder` when a date reads only month first.
   * No row is read until each has a column or an answer.
   */
  missing: string[];
  /** How many rows the sheet holds under its headings. Only the first IMPORT_ROWS_MAX are read. */
  rowCount: number;
  lines: (Line & { row: number })[];
  problems: ImportProblem[];
};
/** `unfinished`: the lines are saved, and a fault stopped the rest. The list is the record of what landed. */
export type ImportSaved = { added: number; alreadyThere: number; refused: number; unfinished: boolean };
export type StockLineRead = StockImportLine & StockLineMark;
/** What the import route answers. `list` is null for costs. `saved` is null until the operator confirms. */
export type BusinessImport = SheetRead<StockLineRead | CostLineInput> & { kind: ImportKind; list: StockListFit | null; saved: ImportSaved | null };
/**
 * What the caller knows that the sheet does not say: a corrected column, one supplier or invoice date for every row,
 * or which part of 03/12/2026 comes first: `dayOrder` is "dmy" or "mdy".
 */
export type ImportAnswers = { mapping?: unknown; supplier?: unknown; date?: unknown; dayOrder?: unknown };

const TIED: Record<string, boolean> = { "": false, no: false, n: false, false: false, yes: true, y: true, true: true, tied: true };
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const SHOWN_MAX = 40;

type Heading = { key: string; /** It says the VAT is out. */ net: boolean; /** It holds VAT, or says VAT is inside. */ vat: boolean };

function readHeading(cell: string): Heading {
  const words = cell.slice(0, CELL_MAX).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
    .replace(/\bv a t\b/g, "vat").replace(/\b(excl|exc|excluding)\b/g, "ex");
  const net = /\b(net|nett|goods|ex)\b/.test(words);
  return { key: words.replace(/ (ex vat|ex|gbp|eur)$/, ""), net, vat: !net && words !== "tax point" && /\b(vat|tax)\b/.test(words) };
}

/** "2.50" is 2.5 and "12.00" is 12. No other amount changes. */
const withoutEndZeros = (typed: string) => typed.replace(/^(\d+)\.0+$/, "$1").replace(/^(\d+\.\d*[1-9])0+$/, "$1");

type DayOrder = "dmy" | "mdy";
const NUMBERED_DAY = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})$/;
const withoutTime = (typed: string) => typed.trim().toLowerCase().replace(/[t ]\d{1,2}:\d{2}.*$/, "");

/**
 * A day as a sheet writes it: 2026-12-31, 31/12/2026, 31.12.26 or 31 Dec 2026. Null when it is not one.
 * The day comes first unless `order` says the month does.
 * A YEAR OF TWO DIGITS is 20yy, after slashes, dots or a month name. 26-12-03 reads two ways, so a day with dashes needs its year in full.
 */
export function readSheetDay(typed: string, order: DayOrder = "dmy"): string | null {
  if (typed.length > DAY_MAX) return null;
  const text = withoutTime(typed);
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  const numbered = NUMBERED_DAY.exec(text);
  const worded = /^(\d{1,2})(?:st|nd|rd|th)?[ /-]([a-z]{3,9})[ /,-]+(\d{4}|\d{2})$/.exec(text);
  if (numbered && numbered[2] === "-" && numbered[4]!.length === 2) return null;
  const [first, second] = order === "mdy" ? [3, 1] : [1, 3];
  const [day, month, year] = iso ? [iso[3]!, iso[2]!, iso[1]!]
    : numbered ? [numbered[first]!, numbered[second]!, numbered[4]!]
      : worded ? [worded[1]!, String(MONTHS.findIndex((name) => name.startsWith(worded[2]!)) + 1), worded[3]!] : [];
  if (!day || !month || !year || month === "0") return null;
  return `${year.length === 2 ? `20${year}` : year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

/** 12/25/2026: the second part cannot be a month, so this sheet may write the month first. */
function readsOnlyMonthFirst(typed: string): boolean {
  const numbered = typed.length > DAY_MAX ? null : NUMBERED_DAY.exec(withoutTime(typed));
  return numbered !== null && Number(numbered[1]) <= 12 && Number(numbered[3]) > 12 && Number(numbered[3]) <= 31;
}

type Row = { row: number; cells: string[] };
type Sheet = { headed: boolean; columns: string[]; mapping: ImportMapping; above: Row[]; rows: Row[]; rowCount: number };

/** The row of headings and how many of its cells are known ones. A row under the first needs two, so one cell that reads "case" is not a row of headings. */
function headingsRow(kind: ImportKind, all: readonly Row[]): { at: number; known: number } {
  const names = Object.entries(FIELDS[kind]) as [string, readonly string[]][];
  const knows = ({ key, net }: Heading) => names.some(([field, list]) => list.includes(key) || (net && (WHEN_NET[field]?.includes(key) ?? false)));
  let best = { at: -1, known: 0 };
  all.slice(0, HEADING_ROWS).forEach((row, at) => {
    const known = row.cells.filter((cell) => knows(readHeading(cell))).length;
    if (known > best.known && (at === 0 || known >= 2)) best = { at, known };
  });
  return best;
}

/** The rows, split by the separator that makes a row of headings read. A title row may use another one. */
function splitSheet(kind: ImportKind, text: string): { all: Row[]; at: number } {
  const split = (separator?: string) => readSheetText(text, separator).map((cells, at) => ({ row: at + 1, cells })).filter((row) => row.cells.length > 0);
  const first = split();
  let best = { all: first, ...headingsRow(kind, first) };
  if (best.known < 2) {
    for (const separator of SHEET_SEPARATORS) {
      const all = split(separator);
      const found = headingsRow(kind, all);
      if (found.known > best.known) best = { all, ...found };
    }
  }
  return best;
}

function openSheet(kind: ImportKind, text: string, asked: unknown): Sheet {
  const { all, at } = splitSheet(kind, text);
  const headed = at !== -1;
  const first = all[Math.max(at, 0)]?.cells ?? [];
  const heads = first.map(readHeading);
  const fields = Object.entries(FIELDS[kind]) as [string, readonly string[]][];
  const width = Math.max(0, ...all.map((row) => row.cells.length));
  const chosen = (asked && typeof asked === "object" ? asked : {}) as Record<string, unknown>;
  const mapping: ImportMapping = {};
  const taken = new Set<number>();
  /** Beside a VAT column, a total that does not say net or ex VAT may hold the VAT, so it is never guessed as a cost. */
  const besideVat = heads.some((head) => head.vat);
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
    let found: number | undefined;
    const tries: [string, boolean][] = [...names.map((name): [string, boolean] => [name, field === "total" && besideVat]), ...(WHEN_NET[field] ?? []).map((name): [string, boolean] => [name, true])];
    for (const [name, mustSayNet] of headed ? tries : []) {
      const columns = heads.flatMap((head, column) => (head.key === name && !taken.has(column) && (head.net || !mustSayNet) ? [column] : []));
      // Two columns with one name: the one that says the VAT is out.
      found = columns.find((column) => heads[column]!.net) ?? columns[0];
      if (found !== undefined) break;
    }
    mapping[field] = found ?? null;
    if (found !== undefined) taken.add(found);
  }
  const same = first.map((cell) => cell.toLowerCase());
  const repeatsHeadings = (cells: string[]) => cells.length === same.length && cells.every((cell, column) => cell.toLowerCase() === same[column]);
  const rows = headed ? all.slice(at + 1).filter((row) => !repeatsHeadings(row.cells)) : all;
  return { headed, columns: first, mapping, above: headed ? all.slice(0, at) : [], rows: rows.slice(0, IMPORT_ROWS_MAX), rowCount: rows.length };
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
  // A row above the headings is never dropped without a word.
  for (const { row, cells } of sheet.above) read.problems.push({ row, name: cleanText(cells.find(Boolean)?.slice(0, CELL_MAX), SHOWN_MAX), reason: "This row is above your headings." });
  const used = Object.values(mapping).filter((column): column is number => column !== null);
  for (const { row, cells } of sheet.rows) {
    const cell = (field: string) => cells[mapping[field] ?? -1] ?? "";
    const made = used.some((column) => (cells[column]?.length ?? 0) > CELL_MAX) ? "A cell on this row is too long to read." : line(cell);
    if (typeof made === "string") read.problems.push({ row, name: cleanText(cell("name").slice(0, CELL_MAX), SHOWN_MAX), reason: made });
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
    return { ...clean, parTyped: Boolean(par), countTenths };
  });
}

type HeldLine = Pick<StockLine, "name" | "pack" | "countTenths" | "lastMove">;
/** A sheet's count lands only on a line nothing has happened to: no count, and no delivery or other move that a count would write over. */
export const takesFirstCount = (line: Pick<StockLine, "countTenths" | "lastMove">): boolean => line.countTenths === null && line.lastMove === 0;

/** Each line marked against the list the pub holds now. A line it holds keeps its par and what it holds: only a line nothing has happened to takes the sheet's count. */
export function againstList<Line extends StockImportLine>(lines: readonly Line[], list: readonly HeldLine[]): { lines: (Line & StockLineMark)[]; fit: StockListFit } {
  const held = new Map(list.map((line) => [stockLineKey(line.name, line.pack), line]));
  const marked = lines.map((line) => {
    const mine = held.get(stockLineKey(line.name, line.pack));
    return { ...line, onList: mine !== undefined, countLands: line.countTenths !== null && (mine === undefined || takesFirstCount(mine)) };
  });
  const fresh = marked.filter((line) => !line.onList).length;
  const counts = marked.filter((line) => line.onList && line.countLands).length;
  return { lines: marked, fit: { fresh, held: marked.length - fresh, counts, fits: Math.min(fresh, Math.max(0, STOCK_LINES_MAX - list.length)) } };
}

/**
 * Supplier costs. A line total is used as it is. A cost for one pack is
 * multiplied by the quantity, and is one pack when the sheet has no quantity.
 * A cost is without VAT: a heading that says VAT is inside is never read as
 * one, and neither is a bare "Total" on a sheet with a VAT column.
 * A day is read day first. When a row reads only month first, no row is read until the caller says which the sheet uses.
 */
export function readCostSheet(text: string, today: string, answers: ImportAnswers = {}): SheetRead<CostLineInput> {
  const sheet = openSheet("costs", text, answers.mapping);
  const column = (field: string) => sheet.mapping[field] !== null;
  const supplierForAll = cleanText(answers.supplier, 80);
  const dayForAll = typeof answers.date === "string" ? invoiceDay(answers.date, today) : null;
  const order = answers.dayOrder === "dmy" || answers.dayOrder === "mdy" ? answers.dayOrder : null;
  const dayColumn = sheet.mapping.date ?? -1;
  const needs = [
    !column("name") && "name", !column("supplier") && !supplierForAll && "supplier", !column("pack") && "pack",
    !column("packCost") && !column("total") && "packCost", !column("packCost") && column("total") && !column("quantity") && "quantity",
    !column("date") && !dayForAll && "date",
    order === null && sheet.rows.some(({ cells }) => readsOnlyMonthFirst(cells[dayColumn] ?? "")) && "dayOrder",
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
    const invoiceDate = typedDay ? invoiceDay(readSheetDay(typedDay, order ?? "dmy"), today) : dayForAll;
    if (!invoiceDate) return typedDay ? notA(typedDay, "a day up to today", "Write it like 31/12/2026.") : "This row has no date.";
    const costPence = typedTotal ? pence : pence * quantity;
    return cleanCostLine({ supplier: cell("supplier") || supplierForAll, product: cell("name"), pack: cell("pack"), quantity, costPence, invoiceDate }, today)
      ?? "We could not read this row.";
  });
}
