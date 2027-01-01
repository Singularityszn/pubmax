// What a pub put on, for its verified operator only.
//   GET    ?venueId=               -> 200 { nights }: each quiz, match and deal it sent, and where it stands
//   DELETE { venueId, id, reason } -> 200 { ended }: the pub takes its own one down at once
// A new one is a proposal: POST /api/operator-proposals.

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson } from "@/lib/boundedRequest.server";
import { businessCaller, operatedPub } from "@/lib/businessAccess.server";
import { isPubEndReason } from "@/lib/businessNights";
import { endBusinessNight, readBusinessNights } from "@/lib/businessNights.server";
import { log } from "@/lib/log";
import { assertServerEnv } from "@/lib/serverEnv";

assertServerEnv();

const NIGHT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: Request): Promise<Response> {
  const caller = await businessCaller(request, "business-nights", 30, { read: true });
  if (!caller.ok) return caller.response;
  const pub = await operatedPub(caller.accountId, new URL(request.url).searchParams.get("venueId"));
  if (!pub.ok) return pub.response;
  try {
    return jsonNoStore({ nights: await readBusinessNights(pub.venueId) });
  } catch (error) {
    log("error", "business.nights_failed", { error: error instanceof Error ? error.message : String(error) });
    return publicApiError("We couldn't load what you sent. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}

export async function DELETE(request: Request): Promise<Response> {
  const caller = await businessCaller(request, "business-night-end", 20);
  if (!caller.ok) return caller.response;
  let body: Record<string, unknown>;
  try {
    body = (await boundedJson(request, 1024) ?? {}) as Record<string, unknown>;
  } catch {
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }
  const pub = await operatedPub(caller.accountId, body.venueId);
  if (!pub.ok) return pub.response;
  const { id, reason } = body;
  if (typeof id !== "string" || !NIGHT_ID.test(id) || !isPubEndReason(reason)) {
    return publicApiError("Choose what to end and why.", "INVALID_REQUEST", 400);
  }
  try {
    return await endBusinessNight(pub.venueId, id, reason)
      ? jsonNoStore({ ended: true })
      : publicApiError("That is not showing any more.", "NOT_FOUND", 404);
  } catch (error) {
    log("error", "business.night_end_failed", { error: error instanceof Error ? error.message : String(error) });
    return publicApiError("That did not save. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}
