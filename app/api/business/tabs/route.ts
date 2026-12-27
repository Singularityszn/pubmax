// A pub's tabs: what each table and the bar has ordered, for its verified operator only.
//   GET   ?venueId=[&tabs=open]                   -> 200 BusinessTabs   the open tabs, tonight's closed ones and what the pub sold
//     `tabs=open` leaves the closed tabs out, for a screen that shows the open ones and the night's count.
//   POST  { venueId, key, label }                 -> 201 { tab }        opens a tab for a place in the pub
//   PATCH { venueId, key, id, revision, change }  -> 200 { tab }
//     change: { type: "add", lines: [{ field, name, quantity, unitPence }] }   a round
//           | { type: "quantity", line, quantity } | { type: "remove", line }  `line` is its place on the tab
//           | { type: "close" } | { type: "void" }
// `key` is a uuid the phone makes once for each attempt and sends again on every retry. An attempt that
// arrives twice is written once: the repeat answers the tab as it stands, like the first answer did.
// A change names the revision it read. When another phone changed the tab first, or the tab is no longer
// open, the answer is 409 TAB_CHANGED with the tab as it stands in `details.tab`, and nothing is written.
// The phone then sends the same change with the same key at the revision it was handed.
// A tab names a place, never a drinker. No route here takes a payment.
// A close books what the tab sold on the pub's stock record, once. A stock write that fails never fails the close:
// the next read of the tabs finishes it. A void books nothing.
// Before migration 0341 is applied a read answers `ready: false` and a write answers 503 TABS_NOT_READY.

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson } from "@/lib/boundedRequest.server";
import { businessCaller, operatedPub } from "@/lib/businessAccess.server";
import { changeBusinessTab, readBusinessTabs, withTotal } from "@/lib/businessTabs.server";
import { log } from "@/lib/log";
import { cleanTabChange, cleanTabKey, cleanTabLabel, TAB_LABEL_MAX, TABS_OPEN_MAX } from "@/lib/pubTabs";
import { pubTabsStore, tabsNotReady } from "@/lib/pubTabsStore";
import { assertServerEnv } from "@/lib/serverEnv";

assertServerEnv();

const TAB_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BODY_MAX_BYTES = 16 * 1024;
/** Several staff share one account's budget on a busy night. */
const CHANGES_A_MINUTE = 120;
const REVISION_MAX = 2_147_483_647;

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
  const pub = await operatedPub(caller.accountId, asked.get("venueId"));
  if (!pub.ok) return pub.response;
  try {
    const tabs = await readBusinessTabs(pub.venueId, caller.accountId);
    return jsonNoStore(asked.get("tabs") === "open" ? { ...tabs, closed: [] } : tabs);
  } catch (error) {
    return failed(error, "We could not load your tabs just now.");
  }
}

async function change(request: Request, act: (venueId: string, key: string, body: Body, accountId: string) => Promise<Response>): Promise<Response> {
  const caller = await businessCaller(request, "business-tabs-change", CHANGES_A_MINUTE);
  if (!caller.ok) return caller.response;
  let body: Body;
  try {
    body = (await boundedJson(request, BODY_MAX_BYTES) ?? {}) as Body;
  } catch {
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }
  const pub = await operatedPub(caller.accountId, body.venueId);
  if (!pub.ok) return pub.response;
  const key = cleanTabKey(body.key);
  if (!key) return publicApiError("Send the key of this attempt.", "INVALID_TAB_KEY", 400);
  try {
    return await act(pub.venueId, key, body, caller.accountId);
  } catch (error) {
    return failed(error, "That did not save. Try again.");
  }
}

export async function POST(request: Request): Promise<Response> {
  return change(request, async (venueId, key, body, accountId) => {
    const label = cleanTabLabel(body.label);
    if (!label) return publicApiError(`Name the table or the place, in ${TAB_LABEL_MAX} characters or fewer.`, "INVALID_TAB_LABEL", 400);
    const tab = await pubTabsStore().open(venueId, accountId, label, key);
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
    switch (answer.outcome) {
      case "saved":
      case "repeated":
        return jsonNoStore({ tab: answer.tab });
      case "conflict":
        return publicApiError(
          answer.tab.status === "open" ? "This tab changed on another phone. Here it is now." : "This tab is no longer open. Here it is now.",
          "TAB_CHANGED", 409, { details: { tab: answer.tab } },
        );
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
