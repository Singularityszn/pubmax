// A pub brings its own sheet in: cells pasted from a spreadsheet, or the text of a CSV file. For its verified operator only.
//   POST { venueId, kind, text, ...answers }                 -> 200 BusinessImport   what the sheet reads as. Nothing is written.
//   POST { venueId, kind, text, ...answers, confirm: true }  -> 201 BusinessImport   with `saved`: added, already there, refused
// `kind` is "stock" or "costs". The answers are what the sheet does not say, and `missing` in the answer names each one the reader still needs:
//   `mapping` names the column of a field, counted from 0, or null. `supplier` and `date` stand for every row of a sheet that has no such column.
//   `dayOrder` is "dmy" or "mdy", for a sheet whose days read both ways. `costPer` is "pack" or "unit": what a cost column is for.
//   `vatPercent` is the VAT inside each cost whose heading does not say ex VAT, and 0 when there is none.
// A cost sheet's answer says in `reading` what it stores: what the cost is for, whether a total is used, the VAT taken off and the day order.
// A stock sheet comes back marked against the list the pub holds: each line says whether it is new, and `list` counts them.
// The sheet is read again on confirm, so only lines lib/pubImport.ts read are written. No part of the sheet is kept.

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson, RequestBodyTooLargeError } from "@/lib/boundedRequest.server";
import { businessCaller, operatedPub } from "@/lib/businessAccess.server";
import { COST_LIST_FULL_LINE } from "@/lib/businessCosts.server";
import { importSheet } from "@/lib/businessImport.server";
import { log } from "@/lib/log";
import { costsNotReady } from "@/lib/pubCostsStore";
import { IMPORT_KINDS, IMPORT_ROWS_MAX, IMPORT_TEXT_MAX, IMPORT_TOO_BIG, type ImportKind } from "@/lib/pubImport";
import { stockNotReady } from "@/lib/pubStockStore";
import { assertServerEnv } from "@/lib/serverEnv";

assertServerEnv();

/** Room for the longest text when every character takes three bytes, and the rest of the body. */
const BODY_MAX_BYTES = 3 * IMPORT_TEXT_MAX + 8 * 1024;
/** The text limit is not the row limit: a sheet of few rows and long cells is told which one it met. */
const TOO_LONG = () => publicApiError(IMPORT_TOO_BIG, "IMPORT_TEXT_TOO_LONG", 413);
const REFUSALS = {
  too_many_rows: () => publicApiError(`Bring in up to ${IMPORT_ROWS_MAX} rows at a time.`, "IMPORT_TOO_LONG", 413),
  not_a_sheet: () => publicApiError("That file is not a sheet we can read. Save it as CSV, or copy the cells and paste them here.", "NOT_A_SHEET", 400),
  nothing_to_save: () => publicApiError("No row on that sheet can be saved yet.", "NOTHING_TO_IMPORT", 400),
  cost_list_full: () => publicApiError(COST_LIST_FULL_LINE, "COST_LIST_FULL", 400),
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
  const { kind, text, mapping, supplier, date, dayOrder, costPer, vatPercent, confirm } = body;
  if (!IMPORT_KINDS.includes(kind as ImportKind)) return publicApiError("Choose what to bring in.", "INVALID_REQUEST", 400);
  if (typeof text !== "string" || !text.trim()) return publicApiError("Paste your list or choose a file.", "INVALID_REQUEST", 400);
  if (text.length > IMPORT_TEXT_MAX) return TOO_LONG();
  try {
    const outcome = await importSheet(pub.venueId, caller.accountId, kind as ImportKind, text, { mapping, supplier, date, dayOrder, costPer, vatPercent }, confirm === true);
    return typeof outcome === "string" ? REFUSALS[outcome]() : jsonNoStore(outcome, { status: outcome.saved ? 201 : 200 });
  } catch (error) {
    if (stockNotReady(error)) return publicApiError("Stock is not ready yet.", "STOCK_NOT_READY", 503);
    if (costsNotReady(error)) return publicApiError("Costs are not ready yet.", "COSTS_NOT_READY", 503);
    log("error", "business.import_failed", { error: error instanceof Error ? error.message : String(error) });
    const line = confirm === true ? "That did not save. Try again." : "We could not check that against your list. Try again.";
    return publicApiError(line, "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}
