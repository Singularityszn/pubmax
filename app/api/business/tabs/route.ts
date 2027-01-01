// A pub's tabs: what each table and the bar has ordered, for its verified operator only.
//   GET   ?venueId=[&tabs=open]                   -> 200 BusinessTabs   the open tabs and tonight's closed ones
//     `tabs=open` leaves the closed tabs out, for a screen that shows only the open ones.
//     `stock=<drink>`, once for each drink, also answers which of them still take nothing off the stock, for the operator.
//     No `notInStock` in an answer means that it could not be worked out, never that all is well.
//   POST  { venueId, key, label }                 -> 201 { tab }        opens a tab for a place in the pub
//   PATCH { venueId, key, id, revision, change }  -> 200 { tab }
//     change: { type: "add", lines: [{ field, name, quantity, unitPence }] }   a round
//           | { type: "quantity", line, quantity } | { type: "remove", line }  `line` is its place on the tab. `quantity` only lowers.
//           | { type: "close" } | { type: "void" }
// THE PUB'S PRICE LIST PRICES A ROUND. `unitPence` is the price the phone showed. When the list holds another
// price for a drink of the round, or no longer holds the drink, the answer is 409 PRICE_CHANGED with
// `details.prices: [{ field, unitPence }]` (the price now, or null) and nothing is written. The person agrees
// to the new price, and the phone sends the round at it as a new attempt. So one drink can be on a tab at two prices.
// `key` is a uuid the phone makes once for each attempt and sends again on every retry. An attempt that
// arrives twice is written once: the repeat answers the tab as it stands, like the first answer did.
// A change names the revision it read. When another phone changed the tab first, or the tab is no longer
// open, the answer is 409 TAB_CHANGED with the tab as it stands in `details.tab`, and nothing is written.
// The phone then sends the same change with the same key at the revision it was handed.
// A tab's label is free text for a place in the pub, and a tab has no field for a drinker. No route here takes a payment.
// STOCK LEAVES WITH THE DRINK. A round that is saved takes its pour from the pub's stock in the same write, and a
// drink that comes off or a void puts back what it booked (lib/businessTabs.server.ts). A close and a read book nothing.
// Before migration 0345 is applied a read answers `ready: false` and a write answers 503 TABS_NOT_READY.
// Before migration 0347 is applied a tab works as above and books no stock.

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson } from "@/lib/boundedRequest.server";
import { businessCaller, shiftPub, shiftResponse } from "@/lib/businessAccess.server";
import { changeBusinessTab, drinksNotInStock, readBusinessTabs, withTotal } from "@/lib/businessTabs.server";
import { log } from "@/lib/log";
import { cleanTabChange, cleanTabKey, cleanTabLabel, TAB_LABEL_MAX, TABS_OPEN_MAX } from "@/lib/pubTabs";
import type { PubWriter } from "@/lib/pubStaffStore";
import { pubTabsStore, tabsNotReady } from "@/lib/pubTabsStore";
import { assertServerEnv } from "@/lib/serverEnv";

assertServerEnv();

const TAB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BODY_MAX_BYTES = 16 * 1024;
/** Per account, including a busy night behind the bar. */
const CHANGES_A_MINUTE = 120;
const REVISION_MAX = 2_147_483_647;
/** More than one tab can show at once. */
const STOCK_ASKS_MAX = 100;

type Body = Record<string, unknown>;

const NO_TAB = () => publicApiError("That tab is not here.", "NOT_FOUND", 404);

function failed(error: unknown, line: string): Response {
  if (tabsNotReady(error)) return publicApiError("Tabs are not ready yet.", "TABS_NOT_READY", 503);
  log("error", "business.tabs_failed", { error: error instanceof Error ? error.message : String(error) });
  return publicApiError(line, "STORE_UNAVAILABLE", 503, { retryable: true });
}

export async function GET(request: Request): Promise<Response> {
  const caller = await businessCaller(request, "business-tabs", 60, { read: true });
  if (!caller.ok) return caller.response;
  const asked = new URL(request.url).searchParams;
  const pub = await shiftPub(request, caller.accountId, asked.get("venueId"), "tabs");
  if (!pub.ok) return pub.response;
  try {
    const operator = typeof pub.writer === "string";
    const drinks = operator ? asked.getAll("stock").slice(0, STOCK_ASKS_MAX) : [];
    const [data, notInStock] = await Promise.all([
      readBusinessTabs(pub.venueId, operator && asked.get("tabs") !== "open"),
      drinks.length > 0 ? drinksNotInStock(pub.venueId, drinks) : null,
    ]);
    return await shiftResponse(pub, "tabs", jsonNoStore(notInStock ? { ...data, notInStock } : data));
  } catch (error) {
    return failed(error, "We couldn't load your tabs. Try again.");
  }
}

async function change(request: Request, act: (venueId: string, key: string, body: Body, accountId: PubWriter) => Promise<Response>): Promise<Response> {
  const caller = await businessCaller(request, "business-tabs-change", CHANGES_A_MINUTE);
  if (!caller.ok) return caller.response;
  let body: Body;
  try {
    body = (await boundedJson(request, BODY_MAX_BYTES) ?? {}) as Body;
  } catch {
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }
  const pub = await shiftPub(request, caller.accountId, body.venueId, "tabs");
  if (!pub.ok) return pub.response;
  const key = cleanTabKey(body.key);
  if (!key) return publicApiError("Send the key of this attempt.", "INVALID_TAB_KEY", 400);
  try {
    return await shiftResponse(pub, "tabs", await act(pub.venueId, key, body, pub.writer));
  } catch (error) {
    return failed(error, "That did not save. Try again.");
  }
}

export async function POST(request: Request): Promise<Response> {
  return change(request, async (venueId, key, body, accountId) => {
    const label = cleanTabLabel(body.label);
    if (!label) return publicApiError(`Name the table or the place, in ${TAB_LABEL_MAX} characters or fewer.`, "INVALID_TAB_LABEL", 400);
    const tab = await pubTabsStore().open(venueId, accountId, label, key);
    if (tab && tab.status !== "open" && typeof accountId !== "string") return NO_TAB();
    return tab
      ? jsonNoStore({ tab: withTotal(tab) }, { status: 201 })
      : publicApiError(`A pub keeps ${TABS_OPEN_MAX} tabs open. Close one first.`, "TABS_FULL", 400);
  });
}

export async function PATCH(request: Request): Promise<Response> {
  return change(request, async (venueId, key, { id, revision, change: asked }, accountId) => {
    if (typeof id !== "string" || !TAB_ID.test(id)) return NO_TAB();
    const wanted = cleanTabChange(asked);
    if (!wanted || typeof revision !== "number" || !Number.isInteger(revision) || revision < 0 || revision > REVISION_MAX) {
      return publicApiError("Send the change and the revision of the tab you read.", "INVALID_TAB_CHANGE", 400);
    }
    const answer = await changeBusinessTab(venueId, accountId, id, revision, key, wanted);
    // A replay returns the current tab, which someone else may have closed.
    if (typeof accountId !== "string" && "tab" in answer && answer.tab.status !== "open" && answer.outcome !== "saved") return NO_TAB();
    switch (answer.outcome) {
      case "saved":
      case "repeated":
        return jsonNoStore({ tab: answer.tab, ...(answer.notInStock ? { notInStock: answer.notInStock } : {}) });
      case "conflict":
        return publicApiError(
          answer.tab.status === "open" ? "This tab changed on another phone. Here it is now." : "This tab is no longer open. Here it is now.",
          "TAB_CHANGED", 409, { details: { tab: answer.tab } },
        );
      case "priced":
        return publicApiError("A price has changed. Nothing was added.", "PRICE_CHANGED", 409, { details: { prices: answer.prices } });
      case "refused":
        return publicApiError("That tab cannot take this change.", "INVALID_TAB_CHANGE", 400);
      case "missing":
        return NO_TAB();
      default: {
        const unreachable: never = answer;
        return unreachable;
      }
    }
  });
}
