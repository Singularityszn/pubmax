// GET /api/business/prices/nearby?venueId= - what pubs near this one list for the same drinks, for its verified operator only.
// It reads public listed prices alone: no estimate, and nothing another pub keeps private.
// A drink that fewer than three nearby pubs list is not in the answer. A read that fails answers an empty list.

import { jsonNoStore } from "@/lib/apiResponses";
import { businessCaller, operatedPub } from "@/lib/businessAccess.server";
import { readBusinessPrices } from "@/lib/businessPrices.server";
import { log } from "@/lib/log";
import { loadNearbyDrinkPrices } from "@/lib/pubComparison.server";
import { assertServerEnv } from "@/lib/serverEnv";

assertServerEnv();

export async function GET(request: Request): Promise<Response> {
  const caller = await businessCaller(request, "business-prices-nearby", 30, { read: true });
  if (!caller.ok) return caller.response;
  const pub = await operatedPub(caller.accountId, new URL(request.url).searchParams.get("venueId"));
  if (!pub.ok) return pub.response;
  try {
    const { drinks } = await readBusinessPrices(pub.venueId);
    return jsonNoStore(await loadNearbyDrinkPrices(pub.venueId, drinks.map(({ field }) => field)));
  } catch (error) {
    log("warn", "business.nearby_prices_failed", { error: error instanceof Error ? error.message : String(error) });
    return jsonNoStore({ withinKm: 0, nearby: [] });
  }
}
