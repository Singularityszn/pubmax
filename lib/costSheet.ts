// BROWSER-SAFE LEAF. A pub's own sheet of supplier costs, worked out into cost lines. Pure.
//
// A COST IS NEVER STORED FROM AN INFERENCE. Nothing here reads a heading. The
// caller says which column holds each part of a line, by position, what the
// cost figure is for, whether VAT is in it and, when a figure holds a comma,
// what the comma is. With those answers this module does arithmetic only. A
// two-row heading, a merged heading or a foreign word then cannot change a figure.
//
// THE SCREEN AND THE SERVER RUN THIS ONE FUNCTION. The screen shows its lines,
// the request carries the same text and answers, and the server works them out
// again. `shown` in the request is the count and the sum the screen showed, and
// the server stores nothing when its own reading differs.
//
// A ROW THAT DOES NOT READ COMES BACK WITH ITS REASON and is never guessed.
// Only the six parts of a line leave this module, so a sheet's column of
// customer names never reaches a store.
//
// A DAY IS READ DAY FIRST, as the UK writes it, or year first with the year in
// four digits. That is a fixed rule, not a reading of the sheet. Only a day
// written with dashes and a year in two digits can hold its year first
// ("20-12-25"), so when it reads both ways it is refused, not read.

import { currencySymbol, type PriceCurrency } from "@/lib/formatGbp";
import { packFromWords, sheetPackCount } from "@/lib/packMaths";
import { cleanCostLine, costLineKey, PACK_HINT, type CostLineInput } from "@/lib/pubCosts";
import type { ImportProblem } from "@/lib/pubImport";
import { readSheetRows, SHEET_SEPARATORS, type SheetRow } from "@/lib/sheetText";
import { cleanText } from "@/lib/textClean";

export const COST_SHEET_SEPARATORS = SHEET_SEPARATORS;
export type CostSheetSeparator = (typeof COST_SHEET_SEPARATORS)[number];
/** Rows above the first cost: a title, the headings, a second row of headings. */
export const COST_SHEET_SKIP_MAX = 10;
export const COST_COLUMN_MAX = 60;
const VAT_PERCENT_MAX = 30;
/** No part of a line is longer. A longer cell is refused before any pattern reads it. */
const CELL_MAX = 200;
const SHOWN_MAX = 40;
/** A figure is held in ten-thousandths of a pound, so a bottle at 1.0417 loses nothing before it is multiplied. */
const FIGURE_PLACES = 10_000;
const PENCE_MAX = 5_000_000;
/** No invoice a pub still costs from is older. A day before it is a slip of the sheet, such as 01/01/1900. */
const YEARS_BACK = 10;

/** The parts of a row a column can hold. `inPack` is how many bottles or cans one pack holds, when the pack column gives one size only. */
export const COST_ROLES = ["product", "pack", "inPack", "cost", "supplier", "quantity", "date"] as const;
export type CostRole = (typeof COST_ROLES)[number];
/** Each part's column, counted from 0. Null says the sheet has no such column. A product and a cost always have one. */
type CostSheetColumns = { product: number; cost: number } & Record<Exclude<CostRole, "product" | "cost">, number | null>;
export type CostSheetAnswers = {
  separator: CostSheetSeparator;
  /** How many rows sit above the first cost. */
  skip: number;
  columns: CostSheetColumns;
  /** The pack of every row, when the sheet has no pack column. */
  pack: string | null;
  /** The supplier of every row, when the sheet has no supplier column. */
  supplier: string | null;
  /** The day of every row, YYYY-MM-DD, when the sheet has no date column. */
  date: string | null;
  /** What the cost figure buys: one pack as the row writes it, one single bottle or can of that pack, or all the packs on the row. */
  costFor: "pack" | "unit" | "row";
  vat: "out" | "in";
  /** The rate inside the figure when `vat` is "in". */
  vatPercent: number | null;
  /** What a comma in a figure is: "point" for 1,200.50 and "comma" for 1.200,50. Null reads no figure that holds a comma. */
  figures: "point" | "comma" | null;
};
type CostSheetLine = CostLineInput & { row: number };
export type CostSheetRead = { rowCount: number; lines: CostSheetLine[]; problems: ImportProblem[] };
/** What the screen showed: how many lines, and their costs added up. */
export type CostSheetShown = { lines: number; pence: number };

export const FIGURES_NEEDED = "Say how your sheet writes one thousand two hundred and a half: 1,200.50 or 1.200,50.";
/** The screen and the server say this of a rate that `isRate` does not take. */
export const VAT_RATE_NEEDED = `Give the VAT rate: a number up to ${VAT_PERCENT_MAX}, such as 20.`;
export const QUANTITY_NEEDED = "Choose the column that says how many packs, or say the cost is for one pack.";

const isColumn = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value < COST_COLUMN_MAX;
const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);
/** A rate to one decimal place, up to VAT_PERCENT_MAX. THE ONE LIMIT: the screen reads its box through `vatRate`, which asks this. */
const isRate = (value: unknown): value is number => typeof value === "number" && value > 0 && value <= VAT_PERCENT_MAX && Number.isInteger(Math.round(value * 1000) / 100);
/** The rate a person typed, or null when a request with it would be refused. */
export function vatRate(typed: string): number | null {
  const rate = /^\d{1,2}(\.\d)?$/.test(typed.trim()) ? Number(typed) : null;
  return isRate(rate) ? rate : null;
}
const NO_COLUMN: Record<Exclude<CostRole, "product" | "cost">, string> = { pack: "pack", inPack: "number in a pack", supplier: "supplier", quantity: "number of packs", date: "date" };

/**
 * A pack as a cost line holds it, in the words `packFromWords` reads. A word for the case in front of the count goes,
 * and a thousand millilitres or more is written in litres: "Case 24 x 330ml" is "24 x 330ml" and "1000ml" is "1 ltr".
 */
const packWords = (written: string): string => cleanText(written, CELL_MAX).replace(/^(?:case|pack|box|tray|crate)s?(?: of)? (?=\d)/i, "")
  .replace(/(?<![\d.])(\d)(\d)(\d)0 ?ml\b/gi, (_all, litres: string, tenths: string, hundredths: string) => `${litres}${tenths === "0" && hundredths === "0" ? "" : `.${tenths}${hundredths === "0" ? "" : hundredths}`} ltr`);

/** The pack typed for every row, as it is stored, or null when it is not a pack a cost can sit on. */
export function costPack(typed: string): string | null {
  const pack = packWords(cleanText(typed, SHOWN_MAX));
  return packFromWords(pack) ? pack : null;
}

/** Each part's column as a request names it, or the line that names the first one it lacks. */
function cleanColumns(raw: unknown): CostSheetColumns | string {
  const columns = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  for (const part of ["product", "cost"] as const) if (!isColumn(columns[part])) return `Say which column holds the ${part}.`;
  for (const part of ["pack", "inPack", "supplier", "quantity", "date"] as const) {
    if (columns[part] !== null && !isColumn(columns[part])) return `Say which column holds the ${NO_COLUMN[part]}, or that your sheet has none.`;
  }
  const used = COST_ROLES.map((part) => columns[part]).filter((column) => column !== null);
  return new Set(used).size === used.length ? Object.fromEntries(COST_ROLES.map((part) => [part, columns[part]])) as CostSheetColumns : "A column holds one part of a line. Two parts name the same column.";
}

/** The answers a request carries, or the line that names the first one it lacks. No answer has a default. */
export function cleanCostSheetAnswers(raw: unknown): CostSheetAnswers | string {
  const asked = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (!COST_SHEET_SEPARATORS.includes(asked.separator as CostSheetSeparator)) return "Say how your sheet splits its cells: tab, comma or semicolon.";
  if (typeof asked.skip !== "number" || !Number.isInteger(asked.skip) || asked.skip < 0 || asked.skip > COST_SHEET_SKIP_MAX) return "Say which row holds the first cost.";
  const columns = cleanColumns(asked.columns);
  if (typeof columns === "string") return columns;
  const pack = typeof asked.pack === "string" ? costPack(asked.pack) : null;
  if (columns.pack === null && !pack) return `Give the pack of these costs. ${PACK_HINT}`;
  const supplier = cleanText(asked.supplier, 80);
  if (columns.supplier === null && !supplier) return "Give the supplier of these costs.";
  if (columns.date === null && !isDay(asked.date)) return "Give the date of these costs.";
  if (asked.costFor !== "pack" && asked.costFor !== "unit" && asked.costFor !== "row") return "Say what the cost is for: one pack, one single bottle or can, or all the packs on the row.";
  if (asked.costFor === "row" && columns.quantity === null) return QUANTITY_NEEDED;
  if (asked.vat !== "out" && asked.vat !== "in") return "Say whether VAT is in these costs.";
  const rate = asked.vatPercent;
  if (asked.vat === "in" && !isRate(rate)) return VAT_RATE_NEEDED;
  const figures = asked.figures ?? null;
  if (figures !== null && figures !== "point" && figures !== "comma") return FIGURES_NEEDED;
  return {
    separator: asked.separator as CostSheetSeparator, skip: asked.skip, columns,
    pack: columns.pack === null ? pack : null, supplier: columns.supplier === null ? supplier : null, date: columns.date === null ? asked.date as string : null,
    costFor: asked.costFor, vat: asked.vat, vatPercent: asked.vat === "in" ? rate as number : null, figures,
  };
}

/** True when a cost or a number of packs under the first `skip` rows holds a comma. The sheet then has to say what its comma is. */
export function holdsCommaFigure(rows: readonly SheetRow[], skip: number, columns: readonly (number | null)[]): boolean {
  return rows.slice(skip).some((row) => columns.some((column) => column !== null && (row.cells[column] ?? "").includes(",")));
}

/** Thousands in groups of three. No such figure starts with 0: "0,875" is not eight hundred and seventy-five. */
const GROUPED = { ",": /^[1-9]\d{0,2}(,\d{3})+$/, ".": /^[1-9]\d{0,2}(\.\d{3})+$/ };
/** A gap reads only between groups of thousands: "1 200". Any other gap in a figure is two figures, and "25 20" does not read. */
const GAPPED = /^[1-9]\d{0,2}(\s\d{3})+$/;

/**
 * A figure such as "25.20", "£1,420.50", ".50" or "1.0417" in ten-thousandths of a pound, or null.
 * EVERY FIGURE ON A SHEET IS READ THE ONE WAY. `figures` says what a comma is. The other mark only groups thousands,
 * and with no answer a figure that holds a comma does not read.
 */
function readFigure(typed: string, figures: CostSheetAnswers["figures"]): number | null {
  const [group, point] = figures === "comma" ? [".", ","] as const : [",", "."] as const;
  const [whole = "", parts, more] = typed.trim().split(point);
  const pounds = GAPPED.test(whole) ? whole.replace(/\s/g, "") : figures !== null && GROUPED[group].test(whole) ? whole.split(group).join("") : whole;
  if (more !== undefined || !/^\d{0,6}$/.test(pounds) || !/^\d{1,4}$/.test(parts ?? "0") || !(pounds || parts)) return null;
  return Number(pounds) * FIGURE_PLACES + Number((parts ?? "").padEnd(4, "0"));
}

/** A whole number from 1 to 999 written as a figure, such as "2" or "2.00", or null. */
function readWhole(typed: string, figures: CostSheetAnswers["figures"]): number | null {
  const read = readFigure(typed, figures);
  return read !== null && read % FIGURE_PLACES === 0 && read >= FIGURE_PLACES && read <= 999 * FIGURE_PLACES ? read / FIGURE_PLACES : null;
}

/** How many one pack holds, as a column of its own writes it: "24", "case of 24" or "24 cans". */
const IN_PACK = /^(?:(?:case|pack|box|tray|crate)s? of |x ?)?(\d{1,3})(?: ?(?:x|cans?|bottles?|btls?|pk|pack|units?))?$/i;
/** A pack of one: its words name the one thing the cost buys. */
const NAMES_ONE = /\b(keg|cask|firkin|pin|kilderkin|barrel|bottle|can|box)\b/i;

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const two = (value: number) => String(value).padStart(2, "0");
/** A month by its whole name or its first three letters, from 1, or 0: "Decaf" is no month. */
const monthOf = (word: string) => MONTHS.findIndex((name) => [name, name.slice(0, 3), name === "september" ? "sept" : name].includes(word.toLowerCase())) + 1;

/** A day of the calendar as YYYY-MM-DD, or null: there is no 25th month and no 31 November. */
function realDay(year: number, month: number, day: number): string | null {
  const made = new Date(Date.UTC(year, month - 1, day));
  return made.getUTCFullYear() === year && made.getUTCMonth() === month - 1 && made.getUTCDate() === day ? `${year}-${two(month)}-${two(day)}` : null;
}

/** The oldest day an invoice a pub costs from can have. */
const oldestDay = (today: string) => `${Number(today.slice(0, 4)) - YEARS_BACK}${today.slice(4)}`;
/** A day written with dashes and a year in two digits that is an invoice day read day first and read year first: "20-12-25". */
const TWO_DAYS = "two days";

/**
 * A day as a sheet writes it, as YYYY-MM-DD: "2026-12-03", "2026/12/03", "03/12/2026", "3.12.26", "01-12-26", "3 Dec 2026" or "Dec 3 2026".
 * Numbers are day first unless a year in four digits leads. A slash or a dot is always day first: "20/12/25" is 20 Dec 2025.
 * DASHES WITH A YEAR IN TWO DIGITS ARE NOT GUESSED, because a year-first day takes that form: when the first two digits could be the
 * year of an invoice day too, the answer is TWO_DAYS and the row is left out. "01-12-26" reads, because 2001 is no such year.
 */
function readDay(typed: string, today: string): string | null {
  const text = typed.trim().replace(/[ T]\d{1,2}:\d{2}(:\d{2})?$/, "");
  const year = (written: string) => Number(written.length === 2 ? `20${written}` : written);
  const yearFirst = /^(\d{4})([/.-])(\d{1,2})\2(\d{1,2})$/.exec(text);
  if (yearFirst) return realDay(Number(yearFirst[1]), Number(yearFirst[3]), Number(yearFirst[4]));
  const numbers = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})$/.exec(text);
  if (numbers) {
    const led = numbers[2] === "-" && numbers[1]!.length === 2 && numbers[4]!.length === 2 ? realDay(year(numbers[1]!), Number(numbers[3]), Number(numbers[4])) : null;
    return led && led <= today && led >= oldestDay(today) ? TWO_DAYS : realDay(year(numbers[4]!), Number(numbers[3]), Number(numbers[1]));
  }
  const dayFirst = /^(\d{1,2})[ -]([a-z]{3,9})[ -](\d{4}|\d{2})$/i.exec(text);
  if (dayFirst) return realDay(year(dayFirst[3]!), monthOf(dayFirst[2]!), Number(dayFirst[1]));
  const monthFirst = /^([a-z]{3,9}) (\d{1,2}),? (\d{4})$/i.exec(text);
  return monthFirst ? realDay(Number(monthFirst[3]), monthOf(monthFirst[1]!), Number(monthFirst[2])) : null;
}

const notA = (typed: string, what: string, like: string) => `"${cleanText(typed, SHOWN_MAX)}" is not ${what}. Write it like ${like}.`;

export function unitsInPack(text: string): number | null {
  const match = IN_PACK.exec(text);
  return match && Number(match[1]) > 0 ? Number(match[1]) : null;
}

type RowPack = { words: string; inPack: number | null };

/**
 * The pack a row is stored with and how many bottles or cans it holds, or the reason the row has none.
 * THE NUMBER IN A PACK IS NEVER GUESSED. It is the number in its own column, or the count the pack writes
 * ("24 x 330ml"), or one for a pack that names one thing ("11 gal keg", "70cl bottle"). A bare size such as "330ml"
 * gives none, and `inPack` is then null. A pack with a number its reader does not read ("330ml bottle x 24") is refused.
 */
function readRowPack(written: string, counted: string, hasColumn: boolean): RowPack | string {
  const words = packWords(written);
  const pack = packFromWords(words);
  if (!written) return "This row has no pack.";
  const own = sheetPackCount(words);
  if (!pack || own === "ambiguous") return `"${cleanText(written, SHOWN_MAX)}" is not a pack we can cost. ${PACK_HINT}`;
  const given = unitsInPack(counted);
  if (hasColumn && counted && given === null) return notA(counted, "a number in a pack", "24");
  if (given !== null && own !== null && given !== own) return `The pack says ${own} and the number in a pack says ${given}.`;
  const stored = given !== null && given > 1 && own === null ? `${given} x ${words}` : words;
  if (packFromWords(stored)?.units !== (given ?? pack.units)) return `"${cleanText(stored, SHOWN_MAX)}" is not a pack we can cost. ${PACK_HINT}`;
  return { words: stored, inPack: given ?? own ?? (pack.draught || NAMES_ONE.test(words) ? 1 : null) };
}

/** The line a row gives for these answers, or the reason it gives none. */
function readCostRow(cells: readonly string[], answers: CostSheetAnswers, today: string, currency: PriceCurrency): CostLineInput | string {
  const { columns } = answers;
  const cell = (column: number | null) => (column === null ? "" : cells[column] ?? "");
  const pack = readRowPack(columns.pack === null ? answers.pack ?? "" : cell(columns.pack), cell(columns.inPack), columns.inPack !== null);
  const cost = cell(columns.cost);
  const symbols = cost.match(/[£€]/g);
  if (symbols && (symbols.length !== 1 || symbols[0] !== currencySymbol(currency))) return `This pub records costs in ${currency}. Check the currency on this row.`;
  const figure = readFigure(cost.replace(/^[£€]|[£€]$/, ""), answers.figures);
  const quantity = columns.quantity === null ? 1 : readWhole(cell(columns.quantity), answers.figures);
  const day = columns.date === null ? answers.date : readDay(cell(columns.date), today);
  if (!cell(columns.product)) return "This row has no product.";
  if (typeof pack === "string") return pack;
  if (answers.costFor === "unit" && pack.inPack === null) return "This row does not say how many are in a pack. Write the pack like 24 x 330ml, or choose the column that holds the number in a pack.";
  if (!cell(columns.cost)) return "This row has no cost.";
  if (figure === null) return notA(cell(columns.cost), "a cost", "25.20");
  if (figure === 0) return "A cost is more than 0.";
  if (columns.quantity !== null && !cell(columns.quantity)) return "This row does not say how many packs.";
  if (quantity === null) return notA(cell(columns.quantity), "a whole number of packs", "2");
  if (columns.date !== null && !cell(columns.date)) return "This row has no date.";
  if (!day) return notA(cell(columns.date), "a day we can read", "25/12/2026");
  if (day === TWO_DAYS) return `"${cleanText(cell(columns.date), SHOWN_MAX)}" could be two days. Write the year in four digits, like 25/12/2026.`;
  if (day > today) return "This day is after today.";
  if (day < oldestDay(today)) return `This day is more than ${YEARS_BACK} years ago.`;
  if (!(cell(columns.supplier) || answers.supplier)) return "This row has no supplier.";
  // Arithmetic only. A figure for all the packs on the row is the cost of the line. Any other figure is times the number in the pack when it buys one single bottle or can, times how many packs. Then the VAT inside it comes off.
  const whole = answers.costFor === "row" ? figure : figure * (answers.costFor === "unit" ? pack.inPack! : 1) * quantity;
  if (whole > PENCE_MAX * 100) return "This cost is too large to keep.";
  const net = answers.vat === "in" ? (whole * 1000) / (1000 + Math.round(answers.vatPercent! * 10)) : whole;
  const costPence = Math.round(net / 100);
  if (costPence < 1) return "A cost is more than 0.";
  const line = cleanCostLine({ supplier: cell(columns.supplier) || answers.supplier, product: cell(columns.product), pack: pack.words, quantity, costPence, invoiceDate: day }, today);
  // The costs list cuts a long pack short. A cut pack is another pack, so the row is left out.
  return line && line.pack === pack.words ? line : "We could not read this row.";
}

/** One line of a sheet: the line of the costs list, from one supplier. The same product from two suppliers is two costs. */
export const costSheetLineKey = (line: CostLineInput): string => `${costLineKey(line)}|${line.supplier.trim().toLowerCase().replace(/\s+/g, " ")}`;

/**
 * Every row under the first `skip` rows, as a cost line or as a row left out with its reason. The same line twice is one line.
 * `needs` in place of them when a cost or a number of packs holds a comma and no answer says what the comma is.
 */
export function readCostSheet(text: string, answers: CostSheetAnswers, today: string, currency: PriceCurrency = "GBP"): CostSheetRead | { needs: string } {
  const all = readSheetRows(text, answers.separator);
  if (answers.figures === null && holdsCommaFigure(all, answers.skip, [answers.columns.cost, answers.columns.quantity])) return { needs: FIGURES_NEEDED };
  const rows = all.slice(answers.skip);
  const read: CostSheetRead = { rowCount: rows.length, lines: [], problems: [] };
  const used = Object.values(answers.columns).filter((column) => column !== null);
  const seen = new Set<string>();
  for (const { row, lines, cells } of rows) {
    const refuse = (reason: string) => read.problems.push({ row, name: cleanText((cells[answers.columns.product] ?? "").split("\n")[0]!.slice(0, CELL_MAX), SHOWN_MAX), reason });
    if (lines > 1) refuse(`Rows ${row} to ${row + lines - 1} of your sheet read as one row: a cell in quotes runs over them. Take out the line break, or the quote that never closes.`);
    else if (used.some((column) => (cells[column]?.length ?? 0) > CELL_MAX)) refuse("A cell on this row is too long to read.");
    else {
      const made = readCostRow(cells, answers, today, currency);
      if (typeof made === "string") refuse(made);
      else if (seen.has(costSheetLineKey(made))) refuse("This is on your sheet twice.");
      else {
        seen.add(costSheetLineKey(made));
        read.lines.push({ ...made, row });
      }
    }
  }
  return read;
}

export const shownOf = (lines: readonly CostLineInput[]): CostSheetShown => ({ lines: lines.length, pence: lines.reduce((sum, line) => sum + line.costPence, 0) });

/** The words for one pack in a line: "a case" for a pack of many, the pack's own word for a keg, cask or bottle, and "for one 330ml" for a bare size. */
export function packWord(pack: string): string {
  if ((packFromWords(pack)?.units ?? 1) > 1) return "a case";
  const own = NAMES_ONE.exec(pack);
  return own ? `a ${own[1]!.toLowerCase()}` : `for one ${pack}`;
}
