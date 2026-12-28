// A pub brings its stock list in from its own sheet. The sheet is read again
// on confirm, so only lines lib/pubImport.ts read are written, and they go
// through the same store functions as a line typed by hand: every limit, the
// one line for each product and the account that wrote a row hold as they do there.

import "server-only";

import { log } from "@/lib/log";
import {
  againstList, IMPORT_ROWS_MAX, readStockSheet, stockPreview, takesFirstCount,
  type BusinessImport, type ImportAnswers, type ImportProblem, type ImportSaved, type SheetRead, type StockLineRead,
} from "@/lib/pubImport";
import { STOCK_LINES_MAX, stockLineKey } from "@/lib/pubStock";
import { pubStockStore } from "@/lib/pubStockStore";
import { isSheetText } from "@/lib/sheetText";

/** Counts saved together, so a full list takes a few round trips. */
const COUNTS_AT_ONCE = 10;

export type ImportRefusal = "not_a_sheet" | "too_many_rows" | "nothing_to_save" | "stock_changed";

type Written = { lines: (StockLineRead & { row: number })[]; problems: ImportProblem[]; saved: ImportSaved };

/**
 * A line the pub already holds keeps its par. A line never counted, with no
 * delivery or other move, takes the sheet's count as a `count` move on the
 * record of stock changes, unless someone counts it first. `added` is what this call's
 * own write added, so two people who bring the same sheet in at once are not
 * both told that they added it.
 */
async function saveStock(
  venueId: string, accountId: string, read: SheetRead<StockLineRead>, fits: number,
): Promise<Written> {
  const store = pubStockStore();
  const key = (line: { name: string; pack: string }) => stockLineKey(line.name, line.pack);
  // A removal during the write must never make room for a row the preview excluded or recreate a held line.
  const additions = read.lines.filter((line) => !line.onList).slice(0, fits);
  const approved = new Set<StockLineRead>(additions);
  const added = additions.length === 0 ? 0 : await store.add(venueId, accountId, additions.map(({ name, supplier, pack, parTenths, tied }) => ({ name, supplier, pack, parTenths, tied })));
  try {
    const now = new Map((await store.read(venueId)).map((line) => [key(line), line]));
    const landed = (line: StockLineRead) => (line.onList || approved.has(line)) && now.has(key(line));
    const lines = read.lines.filter(landed);
    const missing = read.lines.filter((line) => !landed(line));
    const problems = [...read.problems, ...missing.map(({ row, name }) => ({
      row, name, reason: now.size >= STOCK_LINES_MAX ? `A list holds ${STOCK_LINES_MAX} lines. Remove one first.` : "Your list changed. Check this line again.",
    }))].sort((a, b) => a.row - b.row);
    let unfinished = missing.length > 0 && now.size < STOCK_LINES_MAX;
    const counts = lines.filter((line) => line.countLands);
    // Only a first count on an untouched line can land. The locked write has the final say.
    for (let at = 0; at < counts.length; at += COUNTS_AT_ONCE) {
      await Promise.all(counts.slice(at, at + COUNTS_AT_ONCE).map(async (line) => {
        const stored = now.get(key(line))!;
        const counted = takesFirstCount(stored) && line.countTenths !== null
          ? await store.count(venueId, accountId, stored.id, key(line), line.countTenths, { seen: 0, ifNeverCounted: true })
          : null;
        if (!counted || typeof counted === "string") {
          line.countLands = false;
          unfinished = true;
        }
      }));
    }
    return { lines, problems, saved: { added, alreadyThere: Math.max(0, lines.length - added), refused: problems.length, unfinished } };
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
  venueId: string, accountId: string, text: string, answers: ImportAnswers, confirm: boolean, preview?: unknown,
): Promise<BusinessImport | ImportRefusal> {
  if (!isSheetText(text)) return "not_a_sheet";
  const sheet = readStockSheet(text, answers);
  if (sheet.rowCount > IMPORT_ROWS_MAX) return "too_many_rows";
  if (confirm && sheet.lines.length === 0) return "nothing_to_save";
  const { lines, fit } = againstList(sheet.lines, await pubStockStore().read(venueId));
  if (confirm && preview !== undefined && preview !== stockPreview({ list: fit, lines })) return "stock_changed";
  const read = { ...sheet, lines };
  return { kind: "stock", ...read, list: fit, ...(confirm ? await saveStock(venueId, accountId, read, fit.fits) : { saved: null }) };
}
