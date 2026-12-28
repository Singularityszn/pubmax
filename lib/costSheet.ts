// BROWSER-SAFE LEAF. A pub's own sheet of supplier costs, worked out into cost lines. Pure.
//
// A COST IS NEVER STORED FROM AN INFERENCE. Nothing here reads a heading. The
// caller says which column holds each part of a line, by position, what the
// cost figure is for, and whether VAT is in it. With those answers this module
// does arithmetic only. A two-row heading, a merged heading or a foreign word
// then cannot change a figure.
//
// THE SCREEN AND THE SERVER RUN THIS ONE FUNCTION. The screen shows its lines,
// the request carries the same text and answers, and the server works them out
// again. `shown` in the request is the count and the sum the screen showed, and
// the server stores nothing when its own reading differs.
//
// A ROW THAT DOES NOT READ COMES BACK WITH ITS REASON and is never guessed.
// Only the six parts below leave this module, so a sheet's column of customer
// names never reaches a store.
//
// A DAY IS READ DAY FIRST, as the UK writes it, or year first with dashes.
// That is a fixed rule, not a reading of the sheet.

import { packFromWords } from "@/lib/packMaths";
import { cleanCostLine, costLineKey, PACK_HINT, type CostLineInput } from "@/lib/pubCosts";
import type { ImportProblem } from "@/lib/pubImport";
import { readSheetRows } from "@/lib/sheetText";
import { cleanText } from "@/lib/textClean";

export const COST_SHEET_SEPARATORS = ["\t", ",", ";"] as const;
export type CostSheetSeparator = (typeof COST_SHEET_SEPARATORS)[number];
/** Rows above the first cost: a title, the headings, a second row of headings. */
export const COST_SHEET_SKIP_MAX = 10;
const COLUMN_MAX = 60;
const VAT_PERCENT_MAX = 30;
/** No part of a line is longer. A longer cell is refused before any pattern reads it. */
const CELL_MAX = 200;
const SHOWN_MAX = 40;
/** A figure is held in ten-thousandths of a pound, so a bottle at 1.0417 loses nothing before it is multiplied. */
const FIGURE_PLACES = 10_000;
const PENCE_MAX = 5_000_000;

/** The parts of a cost line a column can hold. */
export const COST_ROLES = ["product", "pack", "cost", "supplier", "quantity", "date"] as const;
export type CostRole = (typeof COST_ROLES)[number];
/** Each part's column, counted from 0. Null says the sheet has no such column. A product, a pack and a cost always have one. */
type CostSheetColumns = { product: number; pack: number; cost: number; supplier: number | null; quantity: number | null; date: number | null };
export type CostSheetAnswers = {
  separator: CostSheetSeparator;
  /** How many rows sit above the first cost. */
  skip: number;
  columns: CostSheetColumns;
  /** The supplier of every row, when the sheet has no supplier column. */
  supplier: string | null;
  /** The day of every row, YYYY-MM-DD, when the sheet has no date column. */
  date: string | null;
  /** What the cost figure buys: one pack as the pack column writes it, or one single bottle or can of that pack. */
  costFor: "pack" | "unit";
  vat: "out" | "in";
  /** The rate inside the figure when `vat` is "in". */
  vatPercent: number | null;
};
type CostSheetLine = CostLineInput & { row: number };
export type CostSheetRead = { rowCount: number; lines: CostSheetLine[]; problems: ImportProblem[] };
/** What the screen showed: how many lines, and their costs added up. */
export type CostSheetShown = { lines: number; pence: number };

const isColumn = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0 && value < COLUMN_MAX;
const isDay = (value: unknown): value is string => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value);

/** The answers a request carries, or the line that names the first one it lacks. No answer has a default. */
export function cleanCostSheetAnswers(raw: unknown): CostSheetAnswers | string {
  const asked = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const columns = (asked.columns && typeof asked.columns === "object" ? asked.columns : {}) as Record<string, unknown>;
  if (!COST_SHEET_SEPARATORS.includes(asked.separator as CostSheetSeparator)) return "Say how your sheet splits its cells: tab, comma or semicolon.";
  if (typeof asked.skip !== "number" || !Number.isInteger(asked.skip) || asked.skip < 0 || asked.skip > COST_SHEET_SKIP_MAX) return "Say which row holds the first cost.";
  for (const part of ["product", "pack", "cost"] as const) if (!isColumn(columns[part])) return `Say which column holds the ${part}.`;
  for (const part of ["supplier", "quantity", "date"] as const) {
    if (columns[part] !== null && !isColumn(columns[part])) return `Say which column holds the ${part === "quantity" ? "number of packs" : part}, or that your sheet has none.`;
  }
  const used = COST_ROLES.map((part) => columns[part]).filter((column) => column !== null);
  if (new Set(used).size !== used.length) return "A column holds one part of a line. Two parts name the same column.";
  const supplier = cleanText(asked.supplier, 80);
  if (columns.supplier === null && !supplier) return "Give the supplier of these costs.";
  if (columns.date === null && !isDay(asked.date)) return "Give the date of these costs.";
  if (asked.costFor !== "pack" && asked.costFor !== "unit") return "Say what the cost is for: one pack, or one single bottle or can.";
  if (asked.vat !== "out" && asked.vat !== "in") return "Say whether VAT is in these costs.";
  const rate = asked.vatPercent;
  if (asked.vat === "in" && !(typeof rate === "number" && rate > 0 && rate <= VAT_PERCENT_MAX && Number.isInteger(Math.round(rate * 1000) / 100))) {
    return "Give the VAT rate that is in these costs.";
  }
  return {
    separator: asked.separator as CostSheetSeparator, skip: asked.skip, columns: columns as CostSheetColumns,
    supplier: columns.supplier === null ? supplier : null, date: columns.date === null ? asked.date as string : null,
    costFor: asked.costFor, vat: asked.vat, vatPercent: asked.vat === "in" ? rate as number : null,
  };
}

/** A figure such as "25.20", "£1,420.50", "25,20" or "1.0417" in ten-thousandths of a pound, or null. */
function readFigure(typed: string): number | null {
  const bare = typed.replace(/[£€\s]/g, "");
  const text = /^\d{1,3}(,\d{3})+(\.\d{1,4})?$/.test(bare) ? bare.replace(/,/g, "") : bare.replace(/^(\d+),(\d{1,2})$/, "$1.$2");
  const read = /^(\d{1,6})(?:\.(\d{1,4}))?$/.exec(text);
  return read ? Number(read[1]) * FIGURE_PLACES + Number((read[2] ?? "").padEnd(4, "0")) : null;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const two = (value: number) => String(value).padStart(2, "0");

/** A day of the calendar as YYYY-MM-DD, or null: there is no 25th month and no 31 November. */
function realDay(year: number, month: number, day: number): string | null {
  const made = new Date(Date.UTC(year, month - 1, day));
  return made.getUTCFullYear() === year && made.getUTCMonth() === month - 1 && made.getUTCDate() === day ? `${year}-${two(month)}-${two(day)}` : null;
}

/** A day as a sheet writes it, as YYYY-MM-DD: "2026-12-03", "03/12/2026", "3.12.26" or "3 Dec 2026". Day first. Dashes need the year in full, because 26-12-03 reads two ways. */
function readDay(typed: string): string | null {
  const text = typed.trim().replace(/[ T]\d{1,2}:\d{2}(:\d{2})?$/, "");
  const year = (written: string) => Number(written.length === 2 ? `20${written}` : written);
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (iso) return realDay(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const numbers = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4}|\d{2})$/.exec(text);
  if (numbers) return numbers[2] === "-" && numbers[4]!.length === 2 ? null : realDay(year(numbers[4]!), Number(numbers[3]), Number(numbers[1]));
  const named = /^(\d{1,2})[ -]([a-z]{3,9})[ -](\d{4}|\d{2})$/i.exec(text);
  const month = named ? MONTHS.findIndex((name) => named[2]!.toLowerCase().startsWith(name)) : -1;
  return named && month !== -1 ? realDay(year(named[3]!), month + 1, Number(named[1])) : null;
}

const notA = (typed: string, what: string, like: string) => `"${cleanText(typed, SHOWN_MAX)}" is not ${what}. Write it like ${like}.`;

/** The line a row gives for these answers, or the reason it gives none. */
function readCostRow(cells: readonly string[], answers: CostSheetAnswers, today: string): CostLineInput | string {
  const { columns } = answers;
  const cell = (column: number | null) => (column === null ? "" : cells[column] ?? "");
  const pack = packFromWords(cell(columns.pack));
  const figure = readFigure(cell(columns.cost));
  const many = /^(\d{1,3})(?:\.0+)?$/.exec(cell(columns.quantity));
  const quantity = columns.quantity === null ? 1 : many ? Number(many[1]) : null;
  const day = columns.date === null ? answers.date : readDay(cell(columns.date));
  if (!cell(columns.product)) return "This row has no product.";
  if (!cell(columns.pack)) return "This row has no pack.";
  if (!pack) return `"${cleanText(cell(columns.pack), SHOWN_MAX)}" is not a pack we can cost. ${PACK_HINT}`;
  if (!cell(columns.cost)) return "This row has no cost.";
  if (figure === null) return notA(cell(columns.cost), "a cost", "25.20");
  if (figure === 0) return "A cost is more than 0.";
  if (columns.quantity !== null && !cell(columns.quantity)) return "This row does not say how many packs.";
  if (quantity === null || quantity < 1) return notA(cell(columns.quantity), "a whole number of packs", "2");
  if (columns.date !== null && !cell(columns.date)) return "This row has no date.";
  if (!day) return notA(cell(columns.date), "a day we can read", "25/12/2026");
  if (day > today) return "This day is after today.";
  if (!(cell(columns.supplier) || answers.supplier)) return "This row has no supplier.";
  // Arithmetic only: the figure, times the number in the pack when it buys one single bottle or can, times how many packs, less the VAT inside it.
  const whole = figure * (answers.costFor === "unit" ? pack.units : 1) * quantity;
  if (whole > PENCE_MAX * 100) return "This cost is too large to keep.";
  const net = answers.vat === "in" ? (whole * 1000) / (1000 + Math.round(answers.vatPercent! * 10)) : whole;
  const costPence = Math.round(net / 100);
  if (costPence < 1) return "A cost is more than 0.";
  return cleanCostLine({ supplier: cell(columns.supplier) || answers.supplier, product: cell(columns.product), pack: cell(columns.pack), quantity, costPence, invoiceDate: day }, today)
    ?? "We could not read this row.";
}

/** Every row under the first `skip` rows, as a cost line or as a row left out with its reason. The same line twice is one line. */
export function readCostSheet(text: string, answers: CostSheetAnswers, today: string): CostSheetRead {
  const rows = readSheetRows(text, answers.separator).slice(answers.skip);
  const read: CostSheetRead = { rowCount: rows.length, lines: [], problems: [] };
  const used = Object.values(answers.columns).filter((column) => column !== null);
  const seen = new Set<string>();
  for (const { row, lines, cells } of rows) {
    const refuse = (reason: string) => read.problems.push({ row, name: cleanText((cells[answers.columns.product] ?? "").split("\n")[0]!.slice(0, CELL_MAX), SHOWN_MAX), reason });
    if (lines > 1) refuse(`Rows ${row} to ${row + lines - 1} of your sheet read as one row: a cell in quotes runs over them. Take out the line break, or the quote that never closes.`);
    else if (used.some((column) => (cells[column]?.length ?? 0) > CELL_MAX)) refuse("A cell on this row is too long to read.");
    else {
      const made = readCostRow(cells, answers, today);
      if (typeof made === "string") refuse(made);
      else if (seen.has(costLineKey(made))) refuse("This is on your sheet twice.");
      else {
        seen.add(costLineKey(made));
        read.lines.push({ ...made, row });
      }
    }
  }
  return read;
}

export const shownOf = (lines: readonly CostLineInput[]): CostSheetShown => ({ lines: lines.length, pence: lines.reduce((sum, line) => sum + line.costPence, 0) });

/** The word for one pack in a line: "a case" for a pack of many, the pack's own word for a keg, cask or bottle. */
export function packWord(pack: string): string {
  if ((packFromWords(pack)?.units ?? 1) > 1) return "a case";
  const own = /\b(keg|cask|firkin|pin|kilderkin|barrel|bottle|can|box)\b/i.exec(pack);
  return own ? `a ${own[1]!.toLowerCase()}` : "each";
}
