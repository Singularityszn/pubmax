// GET /api/business/prices?venueId= - the drinks we list for one pub and the prices it sent, for its verified operator only.
// A new price is a correction: POST /api/operator-proposals.

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { businessCaller, operatedPub } from "@/lib/businessAccess.server";
import { readBusinessPrices } from "@/lib/businessPrices.server";
import { log } from "@/lib/log";
import { assertServerEnv } from "@/lib/serverEnv";

assertServerEnv();

export async function GET(request: Request): Promise<Response> {
  const caller = await businessCaller(request, "business-prices", 30, { read: true });
  if (!caller.ok) return caller.response;
  const pub = await operatedPub(caller.accountId, new URL(request.url).searchParams.get("venueId"));
  if (!pub.ok) return pub.response;
  try {
    return jsonNoStore(await readBusinessPrices(pub.venueId));
  } catch (error) {
    log("error", "business.prices_failed", { error: error instanceof Error ? error.message : String(error) });
    return publicApiError("We could not load your prices just now.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}
