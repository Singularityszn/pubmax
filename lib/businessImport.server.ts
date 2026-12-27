// A pub brings its own sheet in. The sheet is read again on confirm, so only
// lines lib/pubImport.ts read are written, and they go through the same store
// functions as a line typed by hand: every limit, the one line for each
// product and the account that wrote a row hold as they do there.

import "server-only";

import { addCostLines } from "@/lib/businessCosts.server";
import { log } from "@/lib/log";
import { londonDayKey } from "@/lib/londonHour";
import type { CostLineInput } from "@/lib/pubCosts";
import {
  againstList, IMPORT_ROWS_MAX, readCostSheet, readStockSheet, takesFirstCount,
  type ImportAnswers, type ImportKind, type ImportProblem, type SheetRead, type StockImportLine, type StockLineMark, type StockListFit,
} from "@/lib/pubImport";
import { STOCK_LINES_MAX, stockLineKey } from "@/lib/pubStock";
import { pubStockStore } from "@/lib/pubStockStore";

/** Counts saved together, so a full list takes a few round trips. */
const COUNTS_AT_ONCE = 10;

/** `unfinished`: the lines are saved, and a fault stopped the rest. The list is the record of what landed. */
type ImportSaved = { added: number; alreadyThere: number; refused: number; unfinished: boolean };
type StockLineRead = StockImportLine & StockLineMark;
export type BusinessImport = SheetRead<StockLineRead | CostLineInput> & { kind: ImportKind; list: StockListFit | null; saved: ImportSaved | null };
export type ImportRefusal = "too_many_rows" | "nothing_to_save" | "cost_list_full";

type Written<Line> = { lines: (Line & { row: number })[]; problems: ImportProblem[]; saved: ImportSaved };

/**
 * A line the pub already holds keeps its par. A line never counted, with no
 * delivery or other move, takes the sheet's count as a `count` move on the
 * record of stock changes, unless someone counts it first. `added` is what this call's
 * own write added, so two people who bring the same sheet in at once are not
 * both told that they added it.
 */
async function saveStock(
  venueId: string, accountId: string, read: SheetRead<StockLineRead>,
): Promise<Written<StockLineRead>> {
  const store = pubStockStore();
  const key = (line: { name: string; pack: string }) => stockLineKey(line.name, line.pack);
  const added = await store.add(venueId, accountId, read.lines.map(({ name, supplier, pack, parTenths, tied }) => ({ name, supplier, pack, parTenths, tied })));
  try {
    const now = new Map((await store.read(venueId)).map((line) => [key(line), line]));
    const lines = read.lines.filter((line) => now.has(key(line)));
    const full = read.lines.filter((line) => !now.has(key(line)))
      .map(({ row, name }) => ({ row, name, reason: `A list holds ${STOCK_LINES_MAX} lines. Remove one first.` }));
    const counts = lines.flatMap((line) => {
      const stored = now.get(key(line))!;
      return line.countTenths !== null && takesFirstCount(stored) ? [{ id: stored.id, countTenths: line.countTenths }] : [];
    });
    // The store saves a first count only, and only on a line nothing has moved on: a count or a delivery made a moment ago stays.
    for (let at = 0; at < counts.length; at += COUNTS_AT_ONCE) {
      await Promise.all(counts.slice(at, at + COUNTS_AT_ONCE)
        .map(({ id, countTenths }) => store.count(venueId, accountId, id, countTenths, { seen: 0, ifNeverCounted: true })));
    }
    const problems = [...read.problems, ...full].sort((a, b) => a.row - b.row);
    return { lines, problems, saved: { added, alreadyThere: lines.length - added, refused: problems.length, unfinished: false } };
  } catch (error) {
    // The lines are in the list. An answer of "that did not save" would be false, and would send the pub to save them again.
    log("error", "business.import_unfinished", { error: error instanceof Error ? error.message : String(error) });
    const alreadyThere = read.lines.filter((line) => line.onList).length;
    return { lines: read.lines, problems: read.problems, saved: { added, alreadyThere, refused: read.problems.length, unfinished: true } };
  }
}

async function saveCosts(venueId: string, accountId: string, read: SheetRead<CostLineInput>): Promise<Written<CostLineInput> | null> {
  const added = await addCostLines(venueId, accountId, read.lines.map(({ row: _row, ...line }) => line));
  return added === null ? null : {
    lines: read.lines, problems: read.problems,
    saved: { added, alreadyThere: read.lines.length - added, refused: read.problems.length, unfinished: false },
  };
}

/**
 * What the sheet reads as, and with `confirm` what was written. A stock sheet
 * is read against the list the pub holds, so each line says whether it is new
 * before anything is written. THROWS as the stores do. A refusal writes nothing.
 */
export async function importSheet(
  venueId: string, accountId: string, kind: ImportKind, text: string, answers: ImportAnswers, confirm: boolean,
): Promise<BusinessImport | ImportRefusal> {
  if (kind === "costs") {
    const read = readCostSheet(text, londonDayKey(Date.now()), answers);
    if (read.rowCount > IMPORT_ROWS_MAX) return "too_many_rows";
    if (!confirm) return { kind, ...read, list: null, saved: null };
    if (read.lines.length === 0) return "nothing_to_save";
    const saved = await saveCosts(venueId, accountId, read);
    return saved ? { kind, ...read, list: null, ...saved } : "cost_list_full";
  }
  const sheet = readStockSheet(text, answers);
  if (sheet.rowCount > IMPORT_ROWS_MAX) return "too_many_rows";
  if (confirm && sheet.lines.length === 0) return "nothing_to_save";
  const { lines, fit } = againstList(sheet.lines, await pubStockStore().read(venueId));
  const read = { ...sheet, lines };
  return { kind, ...read, list: fit, ...(confirm ? await saveStock(venueId, accountId, read) : { saved: null }) };
}
