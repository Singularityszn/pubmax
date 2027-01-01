// GET /api/business/summary?venueId= - one pub's own figures, for its verified operator only.

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { businessCaller, operatedPub } from "@/lib/businessAccess.server";
import { readBusinessSummary } from "@/lib/businessSummary.server";
import { log } from "@/lib/log";
import { assertServerEnv } from "@/lib/serverEnv";

assertServerEnv();

export async function GET(request: Request): Promise<Response> {
  const caller = await businessCaller(request, "business-summary", 30, { read: true });
  if (!caller.ok) return caller.response;
  const pub = await operatedPub(caller.accountId, new URL(request.url).searchParams.get("venueId"));
  if (!pub.ok) return pub.response;
  try {
    return jsonNoStore({ summary: await readBusinessSummary(pub.venueId) });
  } catch (error) {
    log("error", "business.summary_failed", { error: error instanceof Error ? error.message : String(error) });
    return publicApiError("We couldn't load your figures. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}
