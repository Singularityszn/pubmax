// A pub's orders to its suppliers, for its verified operator only.
//   GET    ?venueId=                                   -> 200 BusinessOrders   open orders, then the newest closed ones
//   POST   { venueId, supplier, lines: [{ id, packs, lineKey? }], key } -> 201 { id }    a draft, from an order draft's items or chosen stock lines
//   PATCH  { venueId, id, revision, status }           -> 200 {}               "sent" or "cancelled"
//   PATCH  { venueId, id, revision, received: [{ lineKey, packs }] } -> 200 {} the packs that arrived, for every line
// We never contact a supplier: the pub sends each order itself. Receiving an order adds its deliveries to the stock record.
// A request sent twice happens once. `key` names the attempt to save: the same key answers 201 with the same id.
// A change sent again after it saved answers 200 again. A change that names an old revision answers 409 ORDER_CHANGED.
// Before migration 0346 is applied a read answers `ready: false` and a write answers 503 ORDERS_NOT_READY.

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson, RequestBodyTooLargeError } from "@/lib/boundedRequest.server";
import { businessCaller, operatedPub } from "@/lib/businessAccess.server";
import { changeOrder, readBusinessOrders, readSupplierPrices, saveOrder } from "@/lib/businessOrders.server";
import { log } from "@/lib/log";
import { cleanOrderRevision, SUPPLIER_ORDERS_OPEN_MAX } from "@/lib/pubOrders";
import { ordersNotReady } from "@/lib/pubOrdersStore";
import { assertServerEnv } from "@/lib/serverEnv";

assertServerEnv();

const ORDER_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// An order names up to 60 products with 170-character keys, including multibyte text.
const ORDER_MAX_BYTES = 64 * 1024;
const CHANGES_A_MINUTE = 30;

type Body = Record<string, unknown>;

const INVALID_ORDER = () => publicApiError("Choose a supplier and how many packs of each line, and send a key for the attempt.", "INVALID_ORDER", 400);
const INVALID_CHANGE = () => publicApiError("Mark the order sent or cancelled, or say what arrived.", "INVALID_ORDER", 400);
const INVALID_ARRIVAL = () => publicApiError("Say how many packs of each line arrived.", "INVALID_ORDER", 400);
const NO_ORDER = () => publicApiError("Choose an order.", "INVALID_REQUEST", 400);

function failed(error: unknown, line: string): Response {
  if (ordersNotReady(error)) return publicApiError("Orders are not ready yet.", "ORDERS_NOT_READY", 503);
  log("error", "business.orders_failed", { error: error instanceof Error ? error.message : String(error) });
  return publicApiError(line, "STORE_UNAVAILABLE", 503, { retryable: true });
}

export async function GET(request: Request): Promise<Response> {
  const caller = await businessCaller(request, "business-orders", 30, { read: true });
  if (!caller.ok) return caller.response;
  const pub = await operatedPub(caller.accountId, new URL(request.url).searchParams.get("venueId"));
  if (!pub.ok) return pub.response;
  try {
    if (new URL(request.url).searchParams.get("compare") === "1") return jsonNoStore({ prices: await readSupplierPrices(pub.venueId) });
    return jsonNoStore(await readBusinessOrders(pub.venueId));
  } catch (error) {
    return failed(error, "We could not load your orders just now.");
  }
}

async function change(request: Request, act: (venueId: string, body: Body, accountId: string) => Promise<Response>): Promise<Response> {
  const caller = await businessCaller(request, "business-orders-change", CHANGES_A_MINUTE);
  if (!caller.ok) return caller.response;
  let body: Body;
  try {
    body = (await boundedJson(request, ORDER_MAX_BYTES) ?? {}) as Body;
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("That order is too large.", "ORDER_TOO_LARGE", 413);
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }
  const pub = await operatedPub(caller.accountId, body.venueId);
  if (!pub.ok) return pub.response;
  try {
    return await act(pub.venueId, body, caller.accountId);
  } catch (error) {
    return failed(error, "That did not save. Try again.");
  }
}

export async function POST(request: Request): Promise<Response> {
  return change(request, async (venueId, { supplier, lines, key, insteadOf, includeOrder }, accountId) => {
    const saved = await saveOrder(venueId, accountId, supplier, lines, key, insteadOf, includeOrder === true);
    if (saved === "invalid") return INVALID_ORDER();
    if (saved === "changed") return publicApiError("Your stock list has changed. Check the order again.", "STOCK_CHANGED", 409);
    if (saved === "twice") return publicApiError("Two of those lines are the same product. Order it once.", "INVALID_ORDER", 400);
    if (saved === "full") return publicApiError(`A pub holds ${SUPPLIER_ORDERS_OPEN_MAX} open orders. Receive or cancel one first.`, "ORDERS_FULL", 400);
    // A retry can find an order already sent or closed on another phone.
    if (includeOrder === true) {
      const current = await readBusinessOrders(venueId);
      const order = current.orders.find((row) => row.id === saved.id);
      if (!order) return publicApiError("Check the latest orders before sending.", "ORDER_CHANGED", 409);
      return jsonNoStore({ id: saved.id, order }, { status: 201 });
    }
    return jsonNoStore(saved, { status: 201 });
  });
}

export async function PATCH(request: Request): Promise<Response> {
  return change(request, async (venueId, { id, revision, status, received }, accountId) => {
    const read = cleanOrderRevision(revision);
    if (typeof id !== "string" || !ORDER_ID.test(id) || read === null) return NO_ORDER();
    const outcome = await changeOrder(venueId, accountId, id, read, { status, received });
    if (outcome === "saved") return jsonNoStore({});
    if (outcome === "conflict") return publicApiError("That order has changed. Load it again.", "ORDER_CHANGED", 409);
    return outcome === "missing" ? NO_ORDER() : received === undefined ? INVALID_CHANGE() : INVALID_ARRIVAL();
  });
}
