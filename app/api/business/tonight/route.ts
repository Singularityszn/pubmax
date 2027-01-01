// GET /api/business/tonight?venueId= - tonight's Plans of two or more people
// with a stop at one pub, as a head count and a quarter hour each, for its
// verified operator only.

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { businessCaller, operatedPub } from "@/lib/businessAccess.server";
import { readBusinessTonight } from "@/lib/businessTonight.server";
import { log } from "@/lib/log";
import { assertServerEnv } from "@/lib/serverEnv";

assertServerEnv();

export async function GET(request: Request): Promise<Response> {
  const caller = await businessCaller(request, "business-tonight", 30, { read: true });
  if (!caller.ok) return caller.response;
  const pub = await operatedPub(caller.accountId, new URL(request.url).searchParams.get("venueId"));
  if (!pub.ok) return pub.response;
  try {
    return jsonNoStore(await readBusinessTonight(pub.venueId));
  } catch (error) {
    log("error", "business.tonight_failed", { error: error instanceof Error ? error.message : String(error) });
    return publicApiError("We couldn't check tonight's plans. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}
