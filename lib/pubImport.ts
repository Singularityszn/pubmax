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
//
// A SHEET THAT READS TWO WAYS IS ASKED, NOT GUESSED. Two columns that could be
// one field, a cost that may be for a case or for one bottle, a column with
// VAT inside: each goes in `missing`, and no row is read until the caller
// answers. A wrong cost the pub trusts is worse than a question.

import { packFromWords, type Pack } from "@/lib/packMaths";
import { cleanCostLine, invoiceDay, PACK_HINT, productKey, readTypedCostPence, type CostLineInput } from "@/lib/pubCosts";
import { cleanStockLine, readTypedTenths, STOCK_LINES_MAX, stockLineKey, type StockLine, type StockLineInput } from "@/lib/pubStock";
import { readSheetText, SHEET_SEPARATORS } from "@/lib/sheetText";
import { cleanText } from "@/lib/textClean";

export const IMPORT_TEXT_MAX = 200_000;
export const IMPORT_ROWS_MAX = 500;
/** The answer to a sheet over IMPORT_TEXT_MAX, from the route and from the screen before it sends one. */
export const IMPORT_TOO_BIG = "That sheet is too big to read at once. Bring it in a part at a time.";
/** The answer to a picture, a workbook or another file that is not a sheet, from the route and from the screen before it sends one. */
export const NOT_A_SHEET = "That file is not a sheet we can read. Save it as CSV, or copy the cells and paste them here.";
/** No part of a line is longer. A longer cell is refused before any pattern reads it. */
const CELL_MAX = 200;
const DAY_MAX = 40;
/** The headings are one of the first rows: a sheet may carry a title above them. */
const HEADING_ROWS = 5;

/**
 * The headings real sheets use for each field. A heading is compared without case, punctuation or the words that say
 * whether VAT is inside. WHEN TWO COLUMNS OF A SHEET COULD BE ONE FIELD, NEITHER IS CHOSEN: the field goes in `missing`.
 * A NAME THAT MAY MEAN SOMETHING ELSE IS NOT HERE, so the pub names that column: a bare "Qty" on a stock sheet may be an order,
 * "Each" is one bottle of a case, and a bare "Price" may be what the pub charges.
 */
const NAME = ["item", "item name", "product", "product name", "description", "name", "stock item", "drink", "brand"];
const SUPPLIER = ["supplier", "supplier name", "vendor", "wholesaler", "distributor", "brewery"];
const PACK = ["pack", "pack size", "case size", "case", "size", "unit size", "unit", "uom", "format"];
/**
 * What a cost column is for, by its heading. `case` is one case or box, so the pack has to say how many it holds.
 * `unit` is one bottle or can of the pack. `unsaid` may be either: "Unit price" is one case on a wholesaler's invoice
 * and one bottle on a pub's own list.
 */
const COST_FOR = {
  pack: ["pack cost", "pack price", "cost per pack", "price per pack", "keg cost", "keg price", "cask cost", "cask price"],
  case: ["case cost", "case price", "cost per case", "price per case", "box cost", "box price"],
  unit: ["bottle cost", "bottle price", "cost per bottle", "price per bottle", "can cost", "can price"],
  unsaid: ["cost", "unit cost", "unit price", "cost price", "net price", "net cost"],
} as const;
type CostFor = keyof typeof COST_FOR;
const costFor = (key: string): CostFor => (Object.keys(COST_FOR) as CostFor[]).find((kind) => (COST_FOR[kind] as readonly string[]).includes(key)) ?? "unsaid";
/** "Units" is how many were bought on one sheet and how many a case holds on the next. It is read after the other columns say which. */
const UNITS = "units";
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
    quantity: ["qty", "quantity", "cases", "packs", "qty ordered", "ordered", "qty delivered", "delivered"],
    /** How many bottles or cans one pack holds. It is part of the pack, never how many were bought. */
    perPack: ["units per case", "units per pack", "per case", "per pack", "case qty", "case quantity", "pack qty", "pack quantity", "qty per case", "qty per pack", "bottles per case"],
    packCost: Object.values(COST_FOR).flat(),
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
   * What the caller has to say before any row is read: a field a line needs that no column gives, a field two columns
   * could be, and the questions `dayOrder` (a date reads only month first), `costPer` (a cost may be for a pack or for
   * one bottle of it) and `vatPercent` (a cost column has VAT inside, or may have).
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
/**
 * How a cost sheet's figures are read, so the preview says what it will store. A line's `costPence` is the cost of the
 * whole line without VAT, for `quantity` packs.
 */
type CostReading = {
  /** What the cost column holds: the cost of one pack, or of one bottle or can in it. Null when the sheet has no cost column, or each row's total says. */
  costPer: "pack" | "unit" | null;
  /** True when a row's line total is stored as it is. */
  total: boolean;
  /** The VAT taken off each cost whose heading does not say ex VAT. 0 when none is taken off. */
  vatPercentOff: number;
  /** The order a day like 03/12/2026 is read in. `daySure` is false when no day on the sheet and no answer settles it. */
  dayOrder: DayOrder;
  daySure: boolean;
};
/** What the import route answers. `list` is null for costs, `reading` for stock. `saved` is null until the operator confirms. */
export type BusinessImport = SheetRead<StockLineRead | CostLineInput> & { kind: ImportKind; list: StockListFit | null; reading: CostReading | null; saved: ImportSaved | null };
/**
 * What the caller knows that the sheet does not say: a corrected column, one supplier or invoice date for every row,
 * which part of 03/12/2026 comes first (`dayOrder` is "dmy" or "mdy"), what a cost column is for (`costPer` is "pack"
 * or "unit") and the VAT inside each cost whose heading does not say ex VAT (`vatPercent`, 0 when there is none).
 */
export type ImportAnswers = { mapping?: unknown; supplier?: unknown; date?: unknown; dayOrder?: unknown; costPer?: unknown; vatPercent?: unknown };

const TIED: Record<string, boolean> = { "": false, no: false, n: false, false: false, yes: true, y: true, true: true, tied: true };
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const SHOWN_MAX = 40;

type Heading = { key: string; /** It says the VAT is out. */ net: boolean; /** It says VAT is inside. */ gross: boolean; /** It holds VAT, or says VAT is inside. */ vat: boolean };

function readHeading(cell: string): Heading {
  const words = cell.slice(0, CELL_MAX).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()
    .replace(/\bv a t\b/g, "vat").replace(/\b(excl|exc|excluding)\b/g, "ex").replace(/\b(incl|including|inclusive of|inclusive|with)\b/g, "inc");
  const net = /\b(net|nett|goods|ex)\b/.test(words);
  const gross = !net && /\b(inc (vat|tax)|gross)\b/.test(words);
  const key = words.replace(/ (ex vat|ex|inc vat|inc tax|gross|gbp|eur)$/, "").replace(/^gross /, "");
  return { key, net, gross, vat: !net && words !== "tax point" && /\b(vat|tax|gross)\b/.test(words) };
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
type Sheet = {
  headed: boolean; columns: string[]; heads: Heading[]; mapping: ImportMapping; above: Row[]; rows: Row[]; rowCount: number;
  /** Fields that two or more columns could be. The headings do not tell them apart, so the caller does. */
  unsure: string[];
  /** The sheet has a column of VAT, or a column that says VAT is inside. */
  besideVat: boolean;
};

const knownHeading = (kind: ImportKind, { key, net }: Heading): boolean =>
  key === UNITS || (Object.entries(FIELDS[kind]) as [string, readonly string[]][]).some(([field, list]) => list.includes(key) || (net && (WHEN_NET[field]?.includes(key) ?? false)));

/** The row of headings and how many of its cells are known ones. A row under the first needs two, so one cell that reads "case" is not a row of headings. */
function headingsRow(kind: ImportKind, all: readonly Row[]): { at: number; known: number } {
  let best = { at: -1, known: 0 };
  all.slice(0, HEADING_ROWS).forEach((row, at) => {
    const known = row.cells.filter((cell) => knownHeading(kind, readHeading(cell))).length;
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

/**
 * A HEADING OF TWO ROWS: "Cost" over "inc VAT" and "ex VAT". The row under the headings is their second row when each
 * of its cells, joined to the heading above it or to the left of that, is a heading we know. Null for any other row,
 * so a row of the sheet is never taken for headings.
 */
function joinedHeadings(kind: ImportKind, top: Row, under: Row | undefined): string[] | null {
  if (!under || under.row !== top.row + 1 || !under.cells.some(Boolean)) return null;
  const width = Math.max(top.cells.length, under.cells.length);
  const joined = Array.from({ length: width }, (_, column) => {
    const below = under.cells[column] ?? "";
    const above = below ? top.cells.slice(0, column + 1).findLast(Boolean) ?? "" : top.cells[column] ?? "";
    return `${above} ${below}`.trim();
  });
  return joined.every((cell, column) => !under.cells[column] || knownHeading(kind, readHeading(cell))) ? joined : null;
}

const namesPack = (head: Heading | undefined) => head !== undefined && ["pack", "case"].includes(costFor(head.key));

/**
 * The column of each field the caller did not name. A COLUMN IS CHOSEN ONLY WHEN IT IS THE ONE COLUMN THE FIELD COULD BE.
 * A column that says VAT is inside is never chosen, and neither is a bare total beside a VAT column: the pub names it,
 * and is then asked for the VAT. `unsure` takes each field that two or more columns could be.
 */
function chooseColumns(kind: ImportKind, heads: readonly Heading[], rows: readonly Row[], mapping: ImportMapping, unsure: string[]): void {
  const taken = new Set(Object.values(mapping));
  const besideVat = heads.some((head) => head.vat);
  for (const [field, names] of Object.entries(FIELDS[kind]) as [string, readonly string[]][]) {
    if (field in mapping) continue;
    let columns = heads.flatMap((head, column) => {
      const named = names.includes(head.key) || (head.net && (WHEN_NET[field]?.includes(head.key) ?? false));
      return named && !taken.has(column) && !head.gross && !(field === "total" && besideVat && !head.net) ? [column] : [];
    });
    // A column that names the pack is the pack's cost, beside any other cost. One that says the VAT is out is the cost, beside one that does not.
    if (field === "packCost" && columns.some((column) => namesPack(heads[column]))) columns = columns.filter((column) => namesPack(heads[column]));
    if (columns.some((column) => heads[column]!.net)) columns = columns.filter((column) => heads[column]!.net);
    // A column of codes is not a name: a name has a letter in it.
    if (field === "name" && columns.length > 1) columns = columns.filter((column) => rows.some(({ cells }) => /[a-z]/i.test(cells[column]?.slice(0, CELL_MAX) ?? "")));
    mapping[field] = columns.length === 1 ? columns[0]! : null;
    if (columns.length === 1) taken.add(columns[0]!);
    else if (columns.length > 1) unsure.push(field);
  }
}

function openSheet(kind: ImportKind, text: string, asked: unknown): Sheet {
  const { all, at } = splitSheet(kind, text);
  const headed = at !== -1;
  const joined = headed ? joinedHeadings(kind, all[at]!, all[at + 1]) : null;
  const first = joined ?? all[Math.max(at, 0)]?.cells ?? [];
  const heads = first.map(readHeading);
  const width = Math.max(0, ...all.map((row) => row.cells.length));
  const chosen = (asked && typeof asked === "object" ? asked : {}) as Record<string, unknown>;
  const same = first.map((cell) => cell.toLowerCase());
  const repeatsHeadings = (cells: string[]) => cells.length === same.length && cells.every((cell, column) => cell.toLowerCase() === same[column]);
  const rows = headed ? all.slice(at + (joined ? 2 : 1)).filter((row) => !repeatsHeadings(row.cells)) : all;
  const mapping: ImportMapping = {};
  const unsure: string[] = [];
  for (const field of Object.keys(FIELDS[kind])) {
    const column = chosen[field];
    if (column === null || (typeof column === "number" && Number.isInteger(column) && column >= 0 && column < width)) mapping[field] = column;
  }
  if (headed) chooseColumns(kind, heads, rows, mapping, unsure);
  else for (const field of Object.keys(FIELDS[kind])) mapping[field] ??= null;
  const units = heads.findIndex((head, column) => head.key === UNITS && !Object.values(mapping).includes(column));
  if (kind === "costs" && headed && units !== -1 && mapping.perPack === null && !("perPack" in chosen)) {
    // Beside a column of how many were bought, or a cost for one case, "Units" is how many a case holds. Anywhere else it may be either.
    if (mapping.quantity !== null || namesPack(heads[mapping.packCost ?? -1])) mapping.perPack = units;
    else if (!("quantity" in chosen)) unsure.push("quantity");
  }
  return {
    headed, columns: first, heads, mapping, unsure, besideVat: heads.some((head) => head.vat),
    above: headed ? all.slice(0, at) : [], rows: rows.slice(0, IMPORT_ROWS_MAX), rowCount: rows.length,
  };
}

/** Reads each row with `line`, which answers the line or the reason the row gives none. */
function readRows<Line>(
  sheet: Sheet,
  needs: (string | false)[],
  line: (cell: (field: string) => string) => Line | string,
): SheetRead<Line> {
  const { headed, columns, mapping, rowCount } = sheet;
  const missing = [...new Set([...needs.filter((field): field is string => Boolean(field)), ...sheet.unsure])];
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
const TWICE = "This is on your sheet twice.";
/** A whole number of packs or of bottles in a pack, 1 to 999, or null. */
const wholeCount = (typed: string) => (/^[1-9]\d{0,2}$/.test(withoutEndZeros(typed)) ? Number(withoutEndZeros(typed)) : null);

/**
 * A stock list. Par starts at one pack when the sheet gives none, like a list started from invoices. A blank count is a line not counted yet.
 * A PACK IS WORDS, AS ON THE STOCK FORM: a stock list also holds limes and crisps, which have no volume. A bare number is refused: it came from another column.
 */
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
    if (/^\d+([.,]\d+)?$/.test(cell("pack"))) return notA(cell("pack"), "a pack", "Write it like 11 gal keg, 70 cl bottle or 24 x 330 ml.");
    if (!cell("supplier") && !supplierForAll) return "This row has no supplier.";
    if (parTenths === null) return notA(par, "a par", PACKS_HINT);
    if (parTenths === 0) return "Par is at least 0.1.";
    if (count && countTenths === null) return notA(count, "a count", PACKS_HINT);
    if (tied === undefined) return "Write yes or no under tied.";
    const clean = cleanStockLine({ name: cell("name"), supplier: cell("supplier") || supplierForAll, pack: cell("pack"), parTenths, tied });
    if (!clean) return "We could not read this row.";
    const key = stockLineKey(clean.name, clean.pack);
    if (seen.has(key)) return TWICE;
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

const money = (pence: number) => (pence / 100).toFixed(2);
/** VAT is 0 to 30 percent, to one decimal place. Null when the caller gave none or one that is not a rate. */
const readVatPercent = (value: unknown) => (typeof value === "number" && value >= 0 && value <= 30 && Number.isInteger(Math.round(value * 1000) / 100) ? Math.round(value * 10) / 10 : null);

type RowPack = { words: string; pack: Pack; /** The pack says how many it holds, in its words or in the sheet's own column. */ counted: boolean };
/** The pack of a row, with the number in a pack from its own column when the sheet has one. Or the reason it does not read. */
function rowPack(typedPack: string, typedPer: string): RowPack | string {
  const words = typedPack.slice(0, CELL_MAX);
  const base = packFromWords(words);
  if (!base) return PACK_HINT;
  if (!typedPer) return { words, pack: base, counted: base.units > 1 || /^1 ?x\b/i.test(words) };
  const inPack = wholeCount(typedPer.slice(0, CELL_MAX));
  if (inPack === null) return notA(typedPer, "a number in a pack", "Write it like 24.");
  if (base.units > 1 && base.units !== inPack) return `The pack says ${base.units} and the sheet says ${inPack} in a pack. Correct one of them.`;
  const full = base.units === 1 && inPack > 1 ? `${inPack} x ${words}` : words;
  const pack = packFromWords(full);
  return pack ? { words: full, pack, counted: true } : PACK_HINT;
}

/**
 * The cost of a whole line, or the reason the row gives none. `cost` is what the cost column holds and `total` the
 * line total, each without VAT and 0 when the row has none. `per` is what the cost is for, or null when the heading
 * does not say: then the total says, and a row with no total is refused.
 */
function lineCostPence(total: number, cost: number, quantity: number, units: number, per: "pack" | "unit" | null): number | string {
  const ways = (per === "unit" ? [units] : per === "pack" || units === 1 ? [1] : [1, units]).map((bottles) => cost * bottles * quantity);
  if (!total) return ways.length > 1 ? `Say whether this cost is for the pack or for one of the ${units} in it.` : ways[0]!;
  // A cost to the penny, times the bottles it is for, may be half a penny out for each.
  const agrees = (sum: number) => Math.abs(total - sum) * 2 <= Math.max(2, sum / cost);
  if (cost && !ways.some(agrees)) return `${quantity} at ${money(ways[0]! / quantity)} comes to ${money(ways[0]!)}, but the total says ${money(total)}. Check which is right.`;
  return total;
}

/** How the days of a sheet read: the order, whether a day or an answer settles it, and whether a row reads only month first. */
function readDayOrder(days: readonly string[], answer: unknown): { order: DayOrder; sure: boolean; asks: boolean } {
  const said = answer === "dmy" || answer === "mdy" ? answer : null;
  const numbered = days.flatMap((typed) => (typed.length > DAY_MAX ? [] : [NUMBERED_DAY.exec(withoutTime(typed))])).filter((day) => day !== null);
  const sure = said !== null || numbered.some((day) => Number(day[1]) > 12) || !numbered.some((day) => Number(day[1]) !== Number(day[3]));
  return { order: said ?? "dmy", sure, asks: said === null && days.some(readsOnlyMonthFirst) };
}

/** How one cost sheet is read: the caller's answers and what its headings say. */
type CostSheetRules = {
  today: string; supplierForAll: string; dayForAll: string | null; dayOrder: DayOrder;
  /** What the cost column's heading names, and what the column is for: null when neither the heading nor the caller says. */
  named: CostFor | null; per: "pack" | "unit" | null;
  /** A figure from the cost column or the total column, with the VAT taken off it. */
  costOf(typed: number): number; totalOf(typed: number): number;
};

/** One row as a cost line, or the reason it gives none. */
function readCostRow(cell: (field: string) => string, rules: CostSheetRules): CostLineInput | string {
  const [typedQuantity, typedTotal, typedCost, typedDay] = [cell("quantity"), cell("total"), cell("packCost"), cell("date")];
  const supplier = cell("supplier") || rules.supplierForAll;
  if (!cell("name")) return "This row has no name.";
  if (!supplier) return "This row has no supplier.";
  const made = rowPack(cell("pack"), cell("perPack"));
  if (typeof made === "string") return made;
  const quantity = typedQuantity ? wholeCount(typedQuantity) : typedTotal ? null : 1;
  if (quantity === null) return typedQuantity ? notA(typedQuantity, "a quantity", "Write whole packs, like 3.") : "This row has no quantity.";
  const [total, cost] = [typedTotal ? readTypedCostPence(typedTotal) : 0, typedCost ? readTypedCostPence(typedCost) : 0];
  if (total === null || cost === null) return notA(total === null ? typedTotal : typedCost, "a cost", "Write it without VAT, like 142.50.");
  if (!total && !cost) return "This row has no cost.";
  if (cost && rules.named === "case" && rules.per === "pack" && !made.pack.draught && !made.counted) return "A case price needs the number in the case. Write the pack like 24 x 330 ml.";
  const invoiceDate = typedDay ? invoiceDay(readSheetDay(typedDay, rules.dayOrder), rules.today) : rules.dayForAll;
  if (!invoiceDate) return typedDay ? notA(typedDay, "a day up to today", "Write it like 31/12/2026.") : "This row has no date.";
  const costPence = lineCostPence(rules.totalOf(total), rules.costOf(cost), quantity, made.pack.units, rules.per);
  if (typeof costPence === "string") return costPence;
  return cleanCostLine({ supplier, product: cell("name"), pack: made.words, quantity, costPence, invoiceDate }, rules.today) ?? "We could not read this row.";
}

/** The fields a cost line needs that the sheet has no column for and the caller gave no answer for. */
function costColumnsNeeded(column: (field: string) => boolean, supplierForAll: boolean, dayForAll: boolean): (string | false)[] {
  return [
    !column("name") && "name", !column("supplier") && !supplierForAll && "supplier", !column("pack") && "pack",
    !column("packCost") && !column("total") && "packCost", !column("packCost") && column("total") && !column("quantity") && "quantity",
    !column("date") && !dayForAll && "date",
  ];
}

/** True when a cost column says VAT is inside, or the total is a bare one beside a column of VAT. */
function mayHoldVat(sheet: Sheet, costHead: Heading | undefined, totalHead: Heading | undefined): boolean {
  return Boolean(costHead?.gross || totalHead?.gross || (totalHead && sheet.besideVat && !totalHead.net));
}

/**
 * Supplier costs. A line stores the cost of the whole line without VAT.
 *
 * A LINE TOTAL IS STORED AS IT IS. Beside a cost for one pack it has to be the quantity times that cost, or the row is refused.
 * A COST IS FOR ONE PACK WHEN ITS HEADING NAMES THE PACK ("Case price"), and for one bottle when it names the bottle.
 * Any other cost column on a sheet with a pack of more than one is asked (`costPer`), unless each row's total says.
 * VAT COMES OFF ONLY AT THE RATE THE CALLER GIVES (`vatPercent`), and only off a cost whose heading does not say ex VAT.
 * A day is read day first. When a row reads only month first, no row is read until the caller says which the sheet uses.
 */
export function readCostSheet(text: string, today: string, answers: ImportAnswers = {}): SheetRead<CostLineInput> & { reading: CostReading } {
  const sheet = openSheet("costs", text, answers.mapping);
  const column = (field: string) => sheet.mapping[field] !== null;
  const cellOf = (cells: readonly string[]) => (field: string) => cells[sheet.mapping[field] ?? -1] ?? "";
  const supplierForAll = cleanText(answers.supplier, 80);
  const dayForAll = typeof answers.date === "string" ? invoiceDay(answers.date, today) : null;
  const day = readDayOrder(sheet.rows.map(({ cells }) => cellOf(cells)("date")), answers.dayOrder);
  const vat = readVatPercent(answers.vatPercent);
  const [costHead, totalHead] = [sheet.heads[sheet.mapping.packCost ?? -1], sheet.heads[sheet.mapping.total ?? -1]];
  const named = costHead ? costFor(costHead.key) : null;
  const said = answers.costPer === "pack" || answers.costPer === "unit" ? answers.costPer : null;
  const per = said ?? (named === "unit" ? "unit" : named === "pack" || named === "case" ? "pack" : null);
  const manyInAPack = sheet.rows.some(({ cells }) => {
    const made = rowPack(cellOf(cells)("pack"), cellOf(cells)("perPack"));
    return typeof made !== "string" && made.pack.units > 1;
  });
  const needs = [
    ...costColumnsNeeded(column, Boolean(supplierForAll), Boolean(dayForAll)),
    day.asks && "dayOrder",
    column("packCost") && per === null && !column("total") && manyInAPack && "costPer",
    vat === null && (answers.vatPercent !== undefined || mayHoldVat(sheet, costHead, totalHead)) && "vatPercent",
  ];
  const withoutVat = (heading: Heading | undefined) => (pence: number) => (vat && !heading?.net ? Math.round((pence * 100) / (100 + vat)) : pence);
  const rules: CostSheetRules = { today, supplierForAll, dayForAll, dayOrder: day.order, named, per, costOf: withoutVat(costHead), totalOf: withoutVat(totalHead) };
  const seen = new Set<string>();
  const read = readRows(sheet, needs, (cell) => {
    const line = readCostRow(cell, rules);
    if (typeof line === "string") return line;
    const key = `${productKey(line.product, line.pack)}|${line.invoiceDate}|${line.quantity}|${line.costPence}`;
    if (seen.has(key)) return TWICE;
    seen.add(key);
    return line;
  });
  const costPer = column("packCost") ? per ?? (manyInAPack ? null : "pack") : null;
  return { ...read, reading: { costPer, total: column("total"), vatPercentOff: vat ?? 0, dayOrder: day.order, daySure: day.sure } };
}
