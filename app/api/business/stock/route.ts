// Operators manage stock. A manager can read the count projection and save a count only.
//   GET    ?venueId=                          -> 200 BusinessStock
//   GET    ?venueId=&line=                    -> 200 { ready, moves }   one line's newest moves
//   POST   { venueId, line }                  -> 201 { added }   one line
//   POST   { venueId, fromInvoices: true }    -> 201 { added }   the pub's confirmed invoice products
//   POST   { venueId, id, key, move }         -> 201 { line }    a delivery or waste: { kind, tenths, note?, key }
//   PATCH  { venueId, id, key, countTenths, seen?, attempt? } -> 200 { line }   a count, saved as the operator goes
//   PATCH  { venueId, id, line }              -> 200 {}
//   DELETE { venueId, id }                    -> 200 { removed }
// We draft the order. The pub sends it: no route here contacts a supplier.
// Before migration 0333 is applied a read answers `ready: false` and a write answers 503 STOCK_NOT_READY.
// `key` beside `id` is the line's product and pack as the screen showed it. A count or a move for a line that is
// another product or pack now answers 400 and saves nothing.
// `move.key` names the attempt. The same key sent again answers 201 and books nothing more.
// A saved count and a saved move answer `line`: the line as it is now, read after the write. The screen shows it as it is.
// `seen` is the line's `lastMove` as the screen read it. When the line has moved since by anything but a sale, the
// count is not saved and the answer is 409 STOCK_CHANGED with the line as it is now in `details.line`. A sale never
// refuses a count: during service a drink goes on a tab between a read and a count.
// `attempt` names one attempt to save a count: `count:` and 8 or more letters, digits and `._-`. The same attempt sent
// again answers 200 with the line as it is now and saves nothing more, whatever moved since. So 409 always means that
// nothing was saved. A count with no `attempt` is a new count each time.
// Before migration 0344 the list and its counts work, a line's moves read `ready: false` and a move answers 503 STOCK_NOT_READY.

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson } from "@/lib/boundedRequest.server";
import { businessCaller, operatedPub, shiftPub, shiftResponse } from "@/lib/businessAccess.server";
import { addStockFromInvoices, countStockLine, readBusinessStock, readStockMoves, recordStockMove } from "@/lib/businessStock.server";
import { log } from "@/lib/log";
import type { PubWriter } from "@/lib/pubStaffStore";
import { cleanCountAttempt, cleanSeenMove, cleanStockLine, cleanStockTenths, isLineKey, STOCK_LINES_MAX, type StockLine } from "@/lib/pubStock";
import { pubStockStore, stockNotReady } from "@/lib/pubStockStore";
import { assertServerEnv } from "@/lib/serverEnv";

assertServerEnv();

const LINE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BODY_MAX_BYTES = 4 * 1024;
/** A count sends one change for each pause in the tapping. */
const CHANGES_A_MINUTE = 120;

type Body = Record<string, unknown>;

const INVALID_LINE = () => publicApiError("Give the line a name, a supplier, a pack and a par.", "INVALID_STOCK_LINE", 400);
const DUPLICATE = () => publicApiError("That is already on your list.", "DUPLICATE_STOCK_LINE", 409);
const FULL = () => publicApiError(`A list holds ${STOCK_LINES_MAX} lines. Remove one first.`, "STOCK_LIST_FULL", 400);
const INVALID_MOVE = () => publicApiError("Send a delivery or waste, how many packs, and a key for the attempt.", "INVALID_STOCK_MOVE", 400);
const NO_LINE = () => publicApiError("Choose a line.", "INVALID_REQUEST", 400);


function failed(error: unknown, line: string): Response {
  if (stockNotReady(error)) return publicApiError("Stock is not ready yet.", "STOCK_NOT_READY", 503);
  log("error", "business.stock_failed", { error: error instanceof Error ? error.message : String(error) });
  return publicApiError(line, "STORE_UNAVAILABLE", 503, { retryable: true });
}

function forCount(line: StockLine | null) {
  if (!line) return null;
  const { id, name, pack, parTenths, countTenths, countedAt, onHandTenths, lastMove } = line;
  return { id, name, pack, parTenths, countTenths, countedAt, onHandTenths, lastMove, supplier: "", tied: false } satisfies StockLine;
}

export async function GET(request: Request): Promise<Response> {
  const caller = await businessCaller(request, "business-stock", 30, { read: true });
  if (!caller.ok) return caller.response;
  const asked = new URL(request.url).searchParams;
  const line = asked.get("line");
  const pub = line === null ? await shiftPub(request, caller.accountId, asked.get("venueId"), "count")
    : await operatedPub(caller.accountId, asked.get("venueId"));
  if (!pub.ok) return pub.response;
  try {
    if (line !== null) {
      const moves = LINE_ID.test(line) ? await readStockMoves(pub.venueId, line) : null;
      return moves ? await shiftResponse(pub, "count", jsonNoStore(moves)) : NO_LINE();
    }
    if (typeof pub.writer !== "string") {
      const lines = (await pubStockStore().read(pub.venueId)).map(forCount);
      return await shiftResponse(pub, "count", jsonNoStore({ ready: true, lines }));
    }
    return await shiftResponse(pub, "count", jsonNoStore(await readBusinessStock(pub.venueId)));
  } catch (error) {
    return failed(error, "We couldn't load your stock. Try again.");
  }
}

async function change(request: Request, act: (venueId: string, body: Body, accountId: string, writer: PubWriter) => Promise<Response>): Promise<Response> {
  const caller = await businessCaller(request, "business-stock-change", CHANGES_A_MINUTE);
  if (!caller.ok) return caller.response;
  let body: Body;
  try {
    body = (await boundedJson(request, BODY_MAX_BYTES) ?? {}) as Body;
  } catch {
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }
  const pub = request.method === "PATCH" && body.line === undefined
    ? await shiftPub(request, caller.accountId, body.venueId, "count")
    : await operatedPub(caller.accountId, body.venueId);
  if (!pub.ok) return pub.response;
  try {
    return await shiftResponse(pub, "count", await act(pub.venueId, body, caller.accountId, pub.writer));
  } catch (error) {
    return failed(error, "That did not save. Try again.");
  }
}

export async function POST(request: Request): Promise<Response> {
  return change(request, async (venueId, body, accountId) => {
    if (body.fromInvoices === true) return jsonNoStore({ added: await addStockFromInvoices(venueId, accountId) }, { status: 201 });
    if (body.move !== undefined) {
      if (typeof body.id !== "string" || !LINE_ID.test(body.id) || !isLineKey(body.key)) return NO_LINE();
      const outcome = await recordStockMove(venueId, accountId, body.id, body.key, body.move);
      return outcome === "missing" ? NO_LINE() : outcome === "invalid" ? INVALID_MOVE() : jsonNoStore(outcome, { status: 201 });
    }
    const line = cleanStockLine(body.line);
    if (!line) return INVALID_LINE();
    // The store holds the limit. These reads only say which of the two reasons stopped the line.
    if ((await pubStockStore().read(venueId)).length >= STOCK_LINES_MAX) return FULL();
    if ((await pubStockStore().add(venueId, accountId, [line])) === 1) return jsonNoStore({ added: 1 }, { status: 201 });
    return (await pubStockStore().read(venueId)).length >= STOCK_LINES_MAX ? FULL() : DUPLICATE();
  });
}

export async function PATCH(request: Request): Promise<Response> {
  return change(request, async (venueId, { id, key, countTenths, seen, attempt, line }, _accountId, writer) => {
    if (typeof id !== "string" || !LINE_ID.test(id)) return NO_LINE();
    if (line === undefined) {
      const count = cleanStockTenths(countTenths, 0);
      const last = seen === undefined ? undefined : cleanSeenMove(seen);
      const tried = attempt === undefined ? undefined : cleanCountAttempt(attempt);
      if (count === null || last === null || tried === null || !isLineKey(key)) return publicApiError("Send the count.", "INVALID_REQUEST", 400);
      if (typeof writer !== "string" && (last === undefined || tried === undefined)) return publicApiError("Read the count again.", "INVALID_REQUEST", 400);
      const outcome = await countStockLine(venueId, writer, id, key, count, last, tried);
      if (outcome === "missing") return NO_LINE();
      const project = (value: StockLine | null) => typeof writer === "string" ? value : forCount(value);
      return "stale" in outcome
        ? publicApiError("That line has changed. Check the new figure.", "STOCK_CHANGED", 409, { details: { line: project(outcome.stale) } })
        : jsonNoStore({ line: project(outcome.line) });
    }
    const clean = cleanStockLine(line);
    if (!clean) return INVALID_LINE();
    const outcome = await pubStockStore().edit(venueId, id, clean);
    return outcome === "saved" ? jsonNoStore({}) : outcome === "duplicate" ? DUPLICATE() : NO_LINE();
  });
}

export async function DELETE(request: Request): Promise<Response> {
  return change(request, async (venueId, { id }) => typeof id === "string" && LINE_ID.test(id)
    ? jsonNoStore({ removed: await pubStockStore().remove(venueId, id) })
    : NO_LINE());
}
