// A verified operator brings in stock, costs or a final till report from a spreadsheet.
//   POST { venueId, kind: "till", text, fields } -> 200 TillPreview. Confirm with the returned stamp.
// The final till report includes closed tabs. Only extra pours move stock. One report per trading day.
//   POST { venueId, kind: "stock", text, ...answers }                 -> 200 BusinessImport   what the sheet reads as. Nothing is written.
//   POST { venueId, kind: "stock", text, ...answers, confirm: true }  -> 201 BusinessImport   with `saved`: added, already there, refused
//   POST { venueId, kind: "costs", text, ...answers, key, shown }     -> 201 CostsImported    the lines stored, the rows left out, and `saved`
// Stock: the answers are what the sheet does not say, and `missing` in the answer names each part of a line the reader still needs:
//   `mapping` names the column of a part, counted from 0, or null. `supplier` and `pack` stand for every row of a sheet that has no such column.
//   The sheet comes back marked against the list the pub holds: each line says whether it is new, and `list` counts them.
//   `unread` names each column that no part of a line is read from.
// Costs: A COST IS NEVER STORED FROM AN INFERENCE. No heading is read. Every answer is required, and a request that lacks one answers 400 ANSWER_NEEDED:
//   `separator`, `skip` (rows above the first cost), `columns` { product, cost, pack | null, inPack | null, supplier | null, quantity | null, date | null } by position,
//   `pack`, `supplier` and `date` for every row when the sheet has no such column, `costFor` "pack" | "unit" | "row" ("row" needs a quantity column),
//   `vat` "out" | "in" with `vatPercent`, and `figures` "point" | "comma" when a cost or a quantity holds a comma: 1,200.50 or 1.200,50.
//   `key` names the attempt: the same key writes once (409 ATTEMPT_SEEN on a repeat). `shown` is { day, lines, pence } as the screen showed them:
//   when the server works out other lines it stores nothing (409 IMPORT_CHANGED). The screen shows the lines from the same function, lib/costSheet.ts.
//   One sheet is written at a time for a pub: a second one at the same moment answers 409 IMPORT_BUSY, stores nothing and may go again with its key.
//   `maxDuration` is the longest a write can run. A pub's turn is held for longer (TURN_HELD_MS in lib/businessImport.server.ts), so raise both together.
// The server reads the sheet again on confirm. No raw sheet is kept.

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson, RequestBodyTooLargeError } from "@/lib/boundedRequest.server";
import { businessCaller, operatedPub, operatorResponse, teamChanged } from "@/lib/businessAccess.server";
import { importCostSheet, importSheet } from "@/lib/businessImport.server";
import { importTill } from "@/lib/businessTill.server";
import { log } from "@/lib/log";
import { IMPORT_KINDS, IMPORT_ROWS_MAX, IMPORT_TEXT_MAX, IMPORT_TOO_BIG, NOT_A_SHEET, type ImportKind } from "@/lib/pubImport";
import { COST_LINES_HELD_MAX, costsNotReady } from "@/lib/pubCostsStore";
import { stockNotReady } from "@/lib/pubStockStore";
import { tillNotReady } from "@/lib/pubTillStore";
import { pubRows, withReportReaders } from "@/lib/pubRows.server";
import { assertServerEnv } from "@/lib/serverEnv";

assertServerEnv();

export const maxDuration = 60;

/** Room for the longest text when every character takes three bytes, and the rest of the body. */
const BODY_MAX_BYTES = 3 * IMPORT_TEXT_MAX + 8 * 1024;
/** The text limit is not the row limit: a sheet of few rows and long cells is told which one it met. */
const TOO_LONG = () => publicApiError(IMPORT_TOO_BIG, "IMPORT_TEXT_TOO_LONG", 413);
const REFUSALS = {
  already_imported: () => publicApiError("A till report for this day is already saved. Check it in Tonight.", "ATTEMPT_SEEN", 409),
  too_many_rows: () => publicApiError(`Bring in up to ${IMPORT_ROWS_MAX} rows at a time.`, "IMPORT_TOO_LONG", 413),
  not_a_sheet: () => publicApiError(NOT_A_SHEET, "NOT_A_SHEET", 400),
  stock_changed: () => publicApiError("Your stock list changed. Check your sheet again before saving.", "CONFLICT", 409),
  nothing_to_save: () => publicApiError("No row on that sheet can be saved yet.", "NOTHING_TO_IMPORT", 400),
  reads_differently: () => publicApiError("Your sheet reads differently now. Check the lines again.", "IMPORT_CHANGED", 409),
  attempt_seen: () => publicApiError("That sheet may already be in. Look at your costs before you bring it in again.", "ATTEMPT_SEEN", 409),
  cost_list_full: () => publicApiError(`We keep ${COST_LINES_HELD_MAX} cost lines for a pub. Remove some first.`, "COST_LIST_FULL", 400),
  busy: () => publicApiError("Another sheet is coming in for this pub. Try again in a moment.", "IMPORT_BUSY", 409, { retryable: true }),
};

export async function POST(request: Request): Promise<Response> {
  const caller = await businessCaller(request, "business-import", 20);
  if (!caller.ok) return caller.response;
  let body: Record<string, unknown>;
  try {
    body = (await boundedJson(request, BODY_MAX_BYTES) ?? {}) as Record<string, unknown>;
  } catch (error) {
    return error instanceof RequestBodyTooLargeError ? TOO_LONG() : publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }
  const pub = await operatedPub(caller.accountId, body.venueId);
  if (!pub.ok) return pub.response;
  const { kind, text, mapping, supplier, pack, confirm } = body;
  if (!IMPORT_KINDS.includes(kind as ImportKind)) return publicApiError("Choose what to bring in.", "INVALID_REQUEST", 400);
  if (typeof text !== "string" || !text.trim()) return publicApiError("Paste your list or choose a file.", "INVALID_REQUEST", 400);
  if (text.length > IMPORT_TEXT_MAX) return TOO_LONG();
  try {
    const before = kind === "till" ? await pubRows(pub.venueId) : undefined;
    const outcome = before ? await withReportReaders(pub.venueId, before, () => importTill(pub.venueId, caller.accountId, text, body, before)) : kind === "costs"
      ? await importCostSheet(pub.venueId, caller.accountId, text, body)
      : await importSheet(pub.venueId, caller.accountId, text, { mapping, supplier, pack }, confirm === true, body.preview);
    const response = outcome === null ? teamChanged()
      : typeof outcome === "string" ? REFUSALS[outcome]()
      : "needs" in outcome ? publicApiError(outcome.needs, "ANSWER_NEEDED", 400)
        : jsonNoStore(outcome, { status: outcome.saved ? 201 : 200 });
    return kind === "till" ? await operatorResponse(caller.accountId, pub.venueId, response, before) : response;
  } catch (error) {
    if (kind === "till" && tillNotReady(error)) return publicApiError("Till reports are not ready yet.", "STORE_UNAVAILABLE", 503);
    if (stockNotReady(error)) return publicApiError("Stock is not ready yet.", "STOCK_NOT_READY", 503);
    if (costsNotReady(error)) return publicApiError("Costs are not ready yet.", "COSTS_NOT_READY", 503);
    log("error", "business.import_failed", { error: error instanceof Error ? error.message : String(error) });
    const line = confirm === true || kind === "costs" ? "That did not save. Try again." : "We could not check that against your list. Try again.";
    return publicApiError(line, "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}
