// A pub brings its own sheet in. The sheet is read again on confirm, so only
// lines lib/pubImport.ts read are written, and they go through the same store
// functions as a line typed by hand: every limit, the one line for each
// product and the account that wrote a row hold as they do there.

import "server-only";

import { addCostLines } from "@/lib/businessCosts.server";
import { londonDayKey } from "@/lib/londonHour";
import type { CostLineInput } from "@/lib/pubCosts";
import {
  IMPORT_ROWS_MAX, readCostSheet, readStockSheet,
  type ImportAnswers, type ImportKind, type ImportProblem, type SheetRead, type StockImportLine,
} from "@/lib/pubImport";
import { STOCK_LINES_MAX, stockLineKey } from "@/lib/pubStock";
import { pubStockStore } from "@/lib/pubStockStore";

/** Counts saved together, so a full list takes a few round trips. */
const COUNTS_AT_ONCE = 10;

type ImportSaved = { added: number; alreadyThere: number; refused: number };
export type BusinessImport = SheetRead<StockImportLine | CostLineInput> & { kind: ImportKind; saved: ImportSaved | null };
export type ImportRefusal = "too_many_rows" | "nothing_to_save" | "cost_list_full";

type Saved<Line> = { lines: (Line & { row: number })[]; problems: ImportProblem[]; saved: ImportSaved };

/** A line the pub already holds keeps its par. A line never counted takes the sheet's count, unless someone counts it first. */
async function saveStock(venueId: string, accountId: string, read: SheetRead<StockImportLine>): Promise<Saved<StockImportLine>> {
  const store = pubStockStore();
  const key = (line: { name: string; pack: string }) => stockLineKey(line.name, line.pack);
  const before = new Set((await store.read(venueId)).map(key));
  await store.add(venueId, accountId, read.lines.map(({ name, supplier, pack, parTenths, tied }) => ({ name, supplier, pack, parTenths, tied })));
  const now = new Map((await store.read(venueId)).map((line) => [key(line), line]));
  const lines = read.lines.filter((line) => now.has(key(line)));
  const full = read.lines.filter((line) => !now.has(key(line)))
    .map(({ row, name }) => ({ row, name, reason: `A list holds ${STOCK_LINES_MAX} lines. Remove one first.` }));
  const counts = lines.flatMap((line) => {
    const stored = now.get(key(line))!;
    return line.countTenths !== null && stored.countTenths === null ? [{ id: stored.id, countTenths: line.countTenths }] : [];
  });
  for (let at = 0; at < counts.length; at += COUNTS_AT_ONCE) {
    await Promise.all(counts.slice(at, at + COUNTS_AT_ONCE).map(({ id, countTenths }) => store.count(venueId, id, countTenths, true)));
  }
  const alreadyThere = lines.filter((line) => before.has(key(line))).length;
  const problems = [...read.problems, ...full].sort((a, b) => a.row - b.row);
  return { lines, problems, saved: { added: lines.length - alreadyThere, alreadyThere, refused: problems.length } };
}

async function saveCosts(venueId: string, accountId: string, read: SheetRead<CostLineInput>): Promise<Saved<CostLineInput> | null> {
  const added = await addCostLines(venueId, accountId, read.lines.map(({ row: _row, ...line }) => line));
  return added === null ? null
    : { lines: read.lines, problems: read.problems, saved: { added, alreadyThere: read.lines.length - added, refused: read.problems.length } };
}

/**
 * What the sheet reads as, and with `confirm` what was written. THROWS as the
 * stores do. A refusal writes nothing.
 */
export async function importSheet(
  venueId: string, accountId: string, kind: ImportKind, text: string, answers: ImportAnswers, confirm: boolean,
): Promise<BusinessImport | ImportRefusal> {
  const read = kind === "stock" ? readStockSheet(text, answers) : readCostSheet(text, londonDayKey(Date.now()), answers);
  if (read.rowCount > IMPORT_ROWS_MAX) return "too_many_rows";
  if (!confirm) return { kind, ...read, saved: null };
  if (read.lines.length === 0) return "nothing_to_save";
  const saved = kind === "stock"
    ? await saveStock(venueId, accountId, read as SheetRead<StockImportLine>)
    : await saveCosts(venueId, accountId, read as SheetRead<CostLineInput>);
  return saved ? { kind, ...read, ...saved } : "cost_list_full";
}
