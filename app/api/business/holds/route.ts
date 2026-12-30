// The area a pub keeps for a table request it said yes to.
//   PATCH { venueId, id, from, to, revision } -> 200 { areaId }
// `from` is the area the tapper saw and `to` is the area to keep. Null is no area.

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson } from "@/lib/boundedRequest.server";
import { businessCaller, operatedPub } from "@/lib/businessAccess.server";
import { decideOutingTable } from "@/lib/outingTables.server";
import { log } from "@/lib/log";
import { assertServerEnv } from "@/lib/serverEnv";
import { tableRevision } from "@/lib/tableService";
import { tableRequestsStore } from "@/lib/tableRequestsStore";

assertServerEnv();

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const area = (value: unknown): value is string | null => value === null || (typeof value === "string" && ID.test(value));

export async function PATCH(request: Request): Promise<Response> {
  const caller = await businessCaller(request, "business-holds", 60);
  if (!caller.ok) return caller.response;
  let body: Record<string, unknown>;
  try {
    body = (await boundedJson(request, 1024) ?? {}) as Record<string, unknown>;
  } catch {
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }
  const pub = await operatedPub(caller.accountId, body.venueId);
  if (!pub.ok) return pub.response;
  if ("hosted" in body) {
    try {
      return await decideOutingTable(caller.accountId, pub.venueId, body.hosted)
        ? jsonNoStore({ saved: true })
        : publicApiError("Check the latest request and the seats available.", "TABLE_REQUEST_CHANGED", 409);
    } catch {
      return publicApiError("That did not save. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
    }
  }
  const { id, from, to } = body;
  const revision = tableRevision(body.revision);
  if (typeof id !== "string" || !ID.test(id) || !area(from) || !area(to) || from === to || revision === null) {
    return publicApiError("Choose a table request and an area.", "INVALID_REQUEST", 400);
  }
  try {
    const held = await tableRequestsStore().hold(id, pub.venueId, caller.accountId, from, to, revision);
    return held
      ? jsonNoStore({ areaId: held.areaId ?? null })
      : publicApiError("This request has changed. Look again.", "TABLE_REQUEST_CHANGED", 409);
  } catch (error) {
    log("error", "business.hold_failed", { error: error instanceof Error ? error.message : String(error) });
    return publicApiError("That did not save. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}
