// BROWSER-SAFE LEAF. A pub's own sheet, read into stock lines. Pure.
//
// PROPOSE THEN CONFIRM. Reading a sheet writes nothing. A row becomes a line
// only when every part of it reads. Any other row comes back with the reason
// and is never guessed.
//
// A COLUMN WITH NO FIELD IS DROPPED HERE. Only the fields below leave this
// module, so a sheet's column of customer names never reaches a store. The
// answer names each column it does not read, so none is dropped without a word.
//
// A SHEET NEVER CHANGES A LINE THE PUB HOLDS. `againstList` says which lines
// are new, so the pub sees that before it saves.
//
// A COLUMN IS CHOSEN ONLY WHEN IT IS THE ONE COLUMN A FIELD COULD BE. When two
// could be, the field goes in `missing` and no row is read until the caller
// names the column.
//
// A delivery can take a line above the count limit. The export keeps the full
// amount. The import refuses that row instead of rounding it down.

import { cleanStockLine, readTypedTenths, STOCK_LINES_MAX, STOCK_TENTHS_MAX, stockLineKey, type StockLine, type StockLineInput } from "@/lib/pubStock";
import { readSheetRows, SHEET_SEPARATORS, type SheetRow } from "@/lib/sheetText";
import { cleanText } from "@/lib/textClean";

export const IMPORT_TEXT_MAX = 200_000;
export const IMPORT_ROWS_MAX = 500;
/** The answer to a sheet over IMPORT_TEXT_MAX, from the route and from the screen before it sends one. */
export const IMPORT_TOO_BIG = "That sheet is too big to read at once. Bring it in a part at a time.";
/** The answer to a picture, a workbook or another file that is not a sheet, from the route and from the screen before it sends one. */
export const NOT_A_SHEET = "That file is not a sheet we can read. Save it as CSV, or copy the cells and paste them here.";
/** No part of a line is longer. A longer cell is refused before any pattern reads it. */
const CELL_MAX = 200;
/** The headings are one of the first rows: a sheet may carry a title above them. */
const HEADING_ROWS = 5;
const SHOWN_MAX = 40;

/**
 * The headings real sheets use for each part of a line, compared without case or punctuation.
 * A NAME THAT MAY MEAN SOMETHING ELSE IS NOT HERE, so the pub names that column: a bare "Qty" may be an order.
 */
const FIELDS = {
  name: ["item", "item name", "item description", "product", "product name", "product description", "description", "name", "stock item", "drink", "brand"],
  supplier: ["supplier", "supplier name", "vendor", "wholesaler", "distributor", "brewery"],
  pack: ["pack", "pack size", "case size", "case", "size", "unit size", "unit", "uom", "format"],
  par: ["par", "par level", "min", "minimum", "min stock", "min level", "min qty", "reorder level", "re order level", "target"],
  count: ["in stock now", "in stock", "stock", "count", "on hand", "qty on hand", "stock on hand", "soh", "current stock", "closing stock", "stock level"],
  tied: ["tied", "landlord", "from landlord"],
} as const;
export type StockImportField = keyof typeof FIELDS;
type Field = StockImportField;
const FIELD_NAMES = Object.keys(FIELDS) as Field[];

/** The list a sheet goes into. Stock is read here. Costs are worked out by lib/costSheet.ts, from the caller's answers only. */
export const IMPORT_KINDS = ["stock", "costs", "till"] as const;
export type ImportKind = (typeof IMPORT_KINDS)[number];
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
  /** What the caller has to say before any row is read: a part a line needs that no column or answer gives, and a part two columns could be. */
  missing: string[];
  /** The columns no part of a line is read from, by heading, or "Column 4" for one with none. */
  unread: string[];
  /** How many rows the sheet holds under its headings. Only the first IMPORT_ROWS_MAX are read. */
  rowCount: number;
  lines: (Line & { row: number })[];
  problems: ImportProblem[];
};
/** `unfinished`: the lines are saved, and a fault stopped the rest. The list is the record of what landed. */
export type ImportSaved = { added: number; alreadyThere: number; refused: number; unfinished: boolean };
export type StockLineRead = StockImportLine & StockLineMark;
/** What the import route answers. `saved` is null until the operator confirms. */
export type BusinessImport = SheetRead<StockLineRead> & { kind: "stock"; list: StockListFit; saved: ImportSaved | null };
/** What the caller knows that the sheet does not say: a corrected column, and one supplier or one pack for every row of a sheet that has no such column. */
export type ImportAnswers = { mapping?: unknown; supplier?: unknown; pack?: unknown };

const TIED: Record<string, boolean> = { "": false, no: false, n: false, false: false, yes: true, y: true, true: true, tied: true };

const headingKey = (cell: string) => cell.slice(0, CELL_MAX).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const fieldsOf = (cell: string): Field[] => FIELD_NAMES.filter((field) => (FIELDS[field] as readonly string[]).includes(headingKey(cell)));

/** "2.50" is 2.5 and "12.00" is 12. No other amount changes. */
const withoutEndZeros = (typed: string) => typed.replace(/^(\d+)\.0+$/, "$1").replace(/^(\d+\.\d*[1-9])0+$/, "$1");

/** The row of headings and how many of its cells are known ones. A lone pack word such as "case" can be a value even on the first row. */
function headingsRow(all: readonly SheetRow[]): { at: number; known: number } {
  let best = { at: -1, known: 0 };
  all.slice(0, HEADING_ROWS).forEach((row, at) => {
    const known = row.cells.filter((cell) => fieldsOf(cell).length > 0).length;
    if (known > best.known && (known >= 2 || (at === 0 && row.cells.some((cell) => fieldsOf(cell).includes("name"))))) best = { at, known };
  });
  return best;
}

/** The rows, split by the separator that makes a row of headings read. A title row may use another one. */
function splitSheet(text: string): { all: SheetRow[]; at: number } {
  const first = readSheetRows(text);
  let best = { all: first, ...headingsRow(first) };
  if (best.known < 2) {
    for (const separator of SHEET_SEPARATORS) {
      const all = readSheetRows(text, separator);
      const found = headingsRow(all);
      if (found.known > best.known) best = { all, ...found };
    }
  }
  return best;
}

type Sheet = Pick<SheetRead<never>, "headed" | "columns" | "mapping" | "unread" | "rowCount"> & {
  above: SheetRow[]; rows: SheetRow[];
  /** Fields that two or more columns could be. The headings do not tell them apart, so the caller does. */
  unsure: string[];
};

function openSheet(text: string, asked: unknown): Sheet {
  const { all, at } = splitSheet(text);
  const headed = at !== -1;
  const first = all[Math.max(at, 0)]?.cells ?? [];
  const width = headed ? first.length : all.reduce((max, row) => Math.max(max, row.cells.length), 0);
  const chosen = (asked && typeof asked === "object" ? asked : {}) as Record<string, unknown>;
  const same = first.map((cell) => cell.toLowerCase());
  const repeatsHeadings = (cells: string[]) => cells.length === same.length && cells.every((cell, column) => cell.toLowerCase() === same[column]);
  const rows = headed ? all.slice(at + 1).filter((row) => !repeatsHeadings(row.cells)) : all;
  const mapping: ImportMapping = {};
  const unsure: string[] = [];
  for (const field of FIELD_NAMES) {
    const column = chosen[field];
    if (column === null || (typeof column === "number" && Number.isInteger(column) && column >= 0 && column < width)) mapping[field] = column;
  }
  const taken = new Set(Object.values(mapping));
  for (const field of FIELD_NAMES) {
    if (field in mapping) continue;
    const columns = headed ? first.flatMap((cell, column) => (fieldsOf(cell).includes(field) && !taken.has(column) ? [column] : [])) : [];
    mapping[field] = columns.length === 1 ? columns[0]! : null;
    if (columns.length > 1) unsure.push(field);
  }
  const read = new Set(Object.values(mapping));
  const unread = Array.from({ length: width }, (_, column) => column)
    .filter((column) => !read.has(column) && ((headed && first[column]) || rows.some((row) => row.cells[column])))
    .map((column) => (headed && cleanText(first[column], SHOWN_MAX)) || `Column ${column + 1}`);
  return {
    headed, columns: first.map((cell) => cleanText(cell, CELL_MAX)), mapping, unsure, unread,
    above: headed ? all.slice(0, at) : [], rows: rows.slice(0, IMPORT_ROWS_MAX), rowCount: rows.length,
  };
}

const notA = (typed: string, what: string) => `"${cleanText(typed, SHOWN_MAX)}" is not ${what}. Write packs like 2 or 2.5.`;

/** The line a row gives, or the reason it gives none. */
function readStockRow(cell: (field: Field) => string, supplierForAll: string, packForAll: string): StockImportLine | string {
  const par = cell("par");
  const count = cell("count");
  const parTenths = par ? readTypedTenths(withoutEndZeros(par)) : 10;
  const countTenths = count ? readTypedTenths(withoutEndZeros(count)) : null;
  const tied = TIED[cell("tied").toLowerCase()];
  const supplier = cell("supplier") || supplierForAll;
  const pack = cell("pack") || packForAll;
  if (!cell("name")) return "This row has no name.";
  if (!pack) return "This row has no pack.";
  if (!supplier) return "This row has no supplier.";
  if (parTenths === null) return notA(par, "a par");
  if (parTenths === 0) return "Par is at least 0.1.";
  if (count && countTenths === null) {
    if (/^\d+(?:[.,]\d+)?$/.test(count) && Number(count.replace(",", ".")) > STOCK_TENTHS_MAX / 10) {
      return `A count can be at most ${STOCK_TENTHS_MAX / 10} packs. Check this row before bringing it in.`;
    }
    return notA(count, "a count");
  }
  if (tied === undefined) return "Write yes or no under tied.";
  const clean = cleanStockLine({ name: cell("name"), supplier, pack, parTenths, tied });
  if (!clean) return "We could not read this row.";
  if (clean.name !== cleanText(cell("name"), CELL_MAX) || clean.pack !== cleanText(pack, CELL_MAX) || clean.supplier !== cleanText(supplier, CELL_MAX)) {
    return "Check the length and spelling of the item, pack and supplier.";
  }
  return { ...clean, parTyped: Boolean(par), countTenths };
}

/**
 * A stock list. Par starts at one pack when the sheet gives none, like a list started from invoices. A blank count is a line not counted yet.
 * A ROW THAT RUNS OVER SEVERAL LINES IS REFUSED. A cell in quotes may hold a line end, and a stray quote reads the same
 * way: the rows between two quotes become one cell. The sheet does not say which it is, so the row comes back with its lines named.
 */
export function readStockSheet(text: string, answers: ImportAnswers = {}): SheetRead<StockImportLine> {
  const { above, rows, unsure, ...sheet } = openSheet(text, answers.mapping);
  const { mapping } = sheet;
  const supplierForAll = cleanText(answers.supplier, CELL_MAX);
  const packForAll = cleanText(answers.pack, CELL_MAX);
  const needs = [mapping.name === null && "name", mapping.supplier === null && !supplierForAll && "supplier", mapping.pack === null && !packForAll && "pack"];
  const read: SheetRead<StockImportLine> = { ...sheet, missing: [...new Set([...needs.filter((field) => field !== false), ...unsure])], lines: [], problems: [] };
  if (read.missing.length > 0) return read;
  // A row above the headings is never dropped without a word.
  for (const { row, cells } of above) read.problems.push({ row, name: cleanText(cells.find(Boolean)?.slice(0, CELL_MAX), SHOWN_MAX), reason: "This row is above your headings." });
  const used = Object.values(mapping).filter((column) => column !== null);
  const headings = sheet.headed ? sheet.columns.map(headingKey).sort() : [];
  let headingsChanged = false;
  const seen = new Set<string>();
  for (const { row, lines, cells } of rows) {
    if (sheet.headed && cells.length !== sheet.columns.length) {
      read.problems.push({ row, name: "", reason: "The number of cells does not match the headings." });
      continue;
    }
    if (sheet.headed && cells.map(headingKey).sort().every((word, index) => word === headings[index])) headingsChanged = true;
    if (headingsChanged) {
      read.problems.push({ row, name: "", reason: "The headings changed. Bring this part in separately." });
      continue;
    }
    const cell = (field: Field) => cells[mapping[field] ?? -1] ?? "";
    const refuse = (reason: string) => read.problems.push({ row, name: cleanText(cell("name").split("\n")[0]!.slice(0, CELL_MAX), SHOWN_MAX), reason });
    if (lines > 1) refuse(`Rows ${row} to ${row + lines - 1} of your sheet read as one row: a cell in quotes runs over them. Take out the line break, or the quote that never closes.`);
    else if (used.some((column) => (cells[column]?.length ?? 0) > CELL_MAX)) refuse("A cell on this row is too long to read.");
    else {
      const made = readStockRow(cell, supplierForAll, packForAll);
      if (typeof made === "string") refuse(made);
      else if (seen.has(stockLineKey(made.name, made.pack))) refuse("This is on your sheet twice.");
      else {
        seen.add(stockLineKey(made.name, made.pack));
        read.lines.push({ ...made, row });
      }
    }
  }
  return read;
}

type HeldLine = Pick<StockLine, "name" | "pack" | "countTenths" | "lastMove">;
/** A sheet's count lands only on a line nothing has happened to: no count, and no delivery or other move that a count would write over. */
export const takesFirstCount = (line: Pick<StockLine, "countTenths" | "lastMove">): boolean => line.countTenths === null && line.lastMove === 0;

/** A compact description of the effects the operator saw, in sheet order. The server recomputes it before writing. */
export function stockPreview({ list, lines }: Pick<BusinessImport, "list" | "lines">): string {
  return `${list.fits}:${lines.map((line) => !line.onList ? "n" : line.countLands ? "c" : "h").join("")}`;
}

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
