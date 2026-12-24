// POST /api/business/code { code, attempt } - staff confirm a guest's visit or give a reward.
// Sending the same attempt again returns the first answer, so a lost reply costs nobody a reward.
// The code names the pub. Only that pub's verified operator can use it, and
// every other reason for a no reads the same.

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson } from "@/lib/boundedRequest.server";
import { businessCaller } from "@/lib/businessAccess.server";
import { log } from "@/lib/log";
import { isPubCodeAttempt, readPubCode } from "@/lib/pubRewards";
import { pubRewardsStore } from "@/lib/pubRewardsStore";
import { assertServerEnv } from "@/lib/serverEnv";
import { resolveCanonicalVenueId } from "@/lib/venueAliases";
import { venueOperatorsStore } from "@/lib/venueOperatorsStore";

assertServerEnv();

export async function POST(request: Request): Promise<Response> {
  // A code is a guess away from a free drink, so an unreachable limiter refuses.
  const caller = await businessCaller(request, "business-code", 30, { failClosed: true });
  if (!caller.ok) return caller.response;
  let body: { code?: unknown; attempt?: unknown };
  try {
    body = (await boundedJson(request, 256) ?? {}) as typeof body;
  } catch {
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }
  const code = readPubCode(body.code);
  if (!code) return publicApiError("A code has six letters and numbers.", "INVALID_REQUEST", 400);
  const { attempt } = body;
  if (!isPubCodeAttempt(attempt)) return publicApiError("Load the page again to check this code.", "INVALID_REQUEST", 400);
  try {
    const store = pubRewardsStore();
    const issued = await store.codeVenue(code);
    const venueId = issued ? await resolveCanonicalVenueId(issued) : null;
    const result = venueId && await venueOperatorsStore().isVerifiedOperator(caller.accountId, venueId)
      ? await store.useCode(code, venueId, attempt) : null;
    return result
      ? jsonNoStore({ result })
      : publicApiError("That code does not work. Ask for a new one.", "CODE_NOT_FOUND", 404);
  } catch (error) {
    log("error", "business.code_failed", { error: error instanceof Error ? error.message : String(error) });
    return publicApiError("We could not check that code. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}
