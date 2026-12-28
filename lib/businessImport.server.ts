// A pub brings its stock list in from its own sheet. The sheet is read again
// on confirm, so only lines lib/pubImport.ts read are written, and they go
// through the same store functions as a line typed by hand: every limit, the
// one line for each product and the account that wrote a row hold as they do there.

import "server-only";

import { log } from "@/lib/log";
import {
  againstList, IMPORT_ROWS_MAX, readStockSheet, takesFirstCount,
  type BusinessImport, type ImportAnswers, type ImportProblem, type ImportSaved, type SheetRead, type StockLineRead,
} from "@/lib/pubImport";
import { STOCK_LINES_MAX, stockLineKey } from "@/lib/pubStock";
import { pubStockStore } from "@/lib/pubStockStore";
import { isSheetText } from "@/lib/sheetText";

/** Counts saved together, so a full list takes a few round trips. */
const COUNTS_AT_ONCE = 10;

export type ImportRefusal = "not_a_sheet" | "too_many_rows" | "nothing_to_save";

type Written = { lines: (StockLineRead & { row: number })[]; problems: ImportProblem[]; saved: ImportSaved };

/**
 * A line the pub already holds keeps its par. A line never counted, with no
 * delivery or other move, takes the sheet's count as a `count` move on the
 * record of stock changes, unless someone counts it first. `added` is what this call's
 * own write added, so two people who bring the same sheet in at once are not
 * both told that they added it.
 */
async function saveStock(
  venueId: string, accountId: string, read: SheetRead<StockLineRead>,
): Promise<Written> {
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
      return line.countTenths !== null && takesFirstCount(stored) ? [{ id: stored.id, lineKey: key(line), countTenths: line.countTenths }] : [];
    });
    // The store saves a first count only, and only on a line nothing has moved on: a count or a delivery made a moment ago stays.
    for (let at = 0; at < counts.length; at += COUNTS_AT_ONCE) {
      await Promise.all(counts.slice(at, at + COUNTS_AT_ONCE)
        .map(({ id, lineKey, countTenths }) => store.count(venueId, accountId, id, lineKey, countTenths, { seen: 0, ifNeverCounted: true })));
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

/**
 * What the sheet reads as, and with `confirm` what was written. The sheet is
 * read against the list the pub holds, so each line says whether it is new
 * before anything is written. THROWS as the store does. A refusal writes nothing.
 */
export async function importSheet(
  venueId: string, accountId: string, text: string, answers: ImportAnswers, confirm: boolean,
): Promise<BusinessImport | ImportRefusal> {
  if (!isSheetText(text)) return "not_a_sheet";
  const sheet = readStockSheet(text, answers);
  if (sheet.rowCount > IMPORT_ROWS_MAX) return "too_many_rows";
  if (confirm && sheet.lines.length === 0) return "nothing_to_save";
  const { lines, fit } = againstList(sheet.lines, await pubStockStore().read(venueId));
  const read = { ...sheet, lines };
  return { kind: "stock", ...read, list: fit, ...(confirm ? await saveStock(venueId, accountId, read) : { saved: null }) };
}
