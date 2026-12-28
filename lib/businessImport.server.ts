// A pub brings its stock list or its supplier costs in from its own sheet. The
// sheet is read again on confirm, so only lines lib/pubImport.ts or
// lib/costSheet.ts read are written, and they go through the same store
// functions as a line typed by hand: every limit, the one line for each
// product and the account that wrote a row hold as they do there.
//
// A COST IS NEVER STORED FROM AN INFERENCE. `importCostSheet` reads no heading.
// It refuses a request that lacks an answer, and it stores nothing when its own
// reading is not the one the screen showed.
//
// ONE SHEET OF COSTS IS WRITTEN AT A TIME FOR A PUB. The write reads the lines
// the pub holds and then adds the new ones, so two sheets at one moment would
// each add the same line. The second waits its turn: it is refused, keeps its
// key, and its retry finds the lines the first one stored.

import "server-only";

import { addCostLines } from "@/lib/businessCosts.server";
import { cleanCostSheetAnswers, costSheetLineKey, readCostSheet, shownOf, type CostSheetRead } from "@/lib/costSheet";
import { currencyForVenueId } from "@/lib/formatGbp";
import { log } from "@/lib/log";
import { londonDayKey } from "@/lib/londonHour";
import { reserveRateLimit } from "@/lib/pintDrops";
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

/** One attempt writes once. The key is held this long, and after that a line the pub holds is still not added again. */
const ATTEMPT_HELD_MS = 10 * 60_000;
const ATTEMPT_KEY = /^[A-Za-z0-9:._-]{8,120}$/;
/**
 * A write holds its pub's turn for longer than the route can run (`maxDuration`, 60 seconds), so no second sheet
 * starts under a slow one. A function that dies gives the turn back after this long.
 */
const TURN_HELD_MS = 90_000;

/**
 * A key held for `ms`, or null when another request holds it.
 * A HOLD IS GIVEN BACK ONLY WHILE IT IS STILL OURS. The limiter refunds the newest hit of a key, not a named one.
 * Inside our own window that hit is ours, because the limit is one. After it, the newest hit is another request's, so nothing is given back.
 */
async function hold(key: string, ms: number) {
  const from = Date.now();
  const held = await reserveRateLimit(key, 1, ms, undefined, { failClosed: true });
  return held && { commit: held.commit, release: async () => Date.now() - from < ms && held.release() };
}

export type CostsImported = CostSheetRead & { kind: "costs"; saved: ImportSaved };
/** `needs` names the answer the request lacks. */
export type CostImportRefusal = ImportRefusal | "reads_differently" | "attempt_seen" | "cost_list_full" | "busy" | { needs: string };

/**
 * A sheet of supplier costs, stored as the caller's answers work it out. `asked` holds the answers of
 * lib/costSheet.ts, `key` for the attempt and `shown`, the count and the sum the screen showed.
 * THE SAME KEY WRITES ONCE: a repeat is refused while the key is held, so a save sent twice never doubles.
 * A fault before any line is stored gives the key back, so the same attempt can go again.
 * A line is new when the pub holds no line with its day, cost, quantity, product, pack and supplier.
 */
export async function importCostSheet(venueId: string, accountId: string, text: string, asked: Record<string, unknown>): Promise<CostsImported | CostImportRefusal> {
  if (!isSheetText(text)) return "not_a_sheet";
  const answers = cleanCostSheetAnswers(asked);
  if (typeof answers === "string") return { needs: answers };
  const shown = (asked.shown && typeof asked.shown === "object" ? asked.shown : {}) as Record<string, unknown>;
  if (typeof asked.key !== "string" || !ATTEMPT_KEY.test(asked.key)) return { needs: "Send a key for this attempt." };
  if (typeof shown.lines !== "number" || typeof shown.pence !== "number") return { needs: "Send how many lines the screen showed, and their sum." };
  const today = londonDayKey(Date.now());
  if (shown.day !== today) return "reads_differently";
  const read = readCostSheet(text, answers, today, currencyForVenueId(venueId));
  if ("needs" in read) return read;
  if (read.rowCount > IMPORT_ROWS_MAX) return "too_many_rows";
  if (read.lines.length === 0) return "nothing_to_save";
  const mine = shownOf(read.lines);
  if (mine.lines !== shown.lines || mine.pence !== shown.pence) return "reads_differently";
  const attempt = await hold(`business-cost-sheet:${venueId}:${asked.key}`, ATTEMPT_HELD_MS);
  if (!attempt) return "attempt_seen";
  let turn;
  let added: number | null;
  try {
    turn = await hold(`business-cost-sheet-turn:${venueId}`, TURN_HELD_MS);
    if (!turn) {
      await attempt.release();
      return "busy";
    }
    added = await addCostLines(venueId, accountId, read.lines.map(({ supplier, product, pack, quantity, costPence, invoiceDate }) => ({ supplier, product, pack, quantity, costPence, invoiceDate })), costSheetLineKey);
  } catch (error) {
    await attempt.release();
    throw error;
  } finally {
    await turn?.release();
  }
  if (added === null) {
    await attempt.release();
    return "cost_list_full";
  }
  attempt.commit();
  return { kind: "costs", ...read, saved: { added, alreadyThere: read.lines.length - added, refused: read.problems.length, unfinished: false } };
}
