// GET /api/business/prices?venueId= - the listed drinks for service. Only operators see edits the pub sent.
// A new price is a correction: POST /api/operator-proposals.

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { businessCaller, shiftPub, shiftResponse } from "@/lib/businessAccess.server";
import { readBusinessPrices } from "@/lib/businessPrices.server";
import { log } from "@/lib/log";
import { assertServerEnv } from "@/lib/serverEnv";

assertServerEnv();

export async function GET(request: Request): Promise<Response> {
  const caller = await businessCaller(request, "business-prices", 30, { read: true });
  if (!caller.ok) return caller.response;
  const pub = await shiftPub(request, caller.accountId, new URL(request.url).searchParams.get("venueId"), "tabs");
  if (!pub.ok) return pub.response;
  try {
    const prices = await readBusinessPrices(pub.venueId);
    const menu = typeof pub.writer === "string" ? prices : {
      drinks: prices.drinks.map(({ field, price }) => ({ field, price })),
      sent: [],
    };
    return await shiftResponse(pub, "tabs", jsonNoStore(menu));
  } catch (error) {
    log("error", "business.prices_failed", { error: error instanceof Error ? error.message : String(error) });
    return publicApiError("We couldn't load your prices. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}
