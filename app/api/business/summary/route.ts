// GET /api/business/summary?venueId= - one pub's own figures, for its verified operator only.

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { callerAuthIdentity } from "@/lib/authServer";
import { readBusinessSummary } from "@/lib/businessSummary.server";
import { log } from "@/lib/log";
import { isLimited } from "@/lib/pintDrops";
import { assertServerEnv } from "@/lib/serverEnv";
import { resolveWritableVenueId } from "@/lib/venueWriteTarget.server";
import { venueOperatorsStore } from "@/lib/venueOperatorsStore";

assertServerEnv();

const VENUE_ID_MAX = 120;

export async function GET(request: Request): Promise<Response> {
  const identity = await callerAuthIdentity(request);
  if (!identity) return publicApiError("Sign in to see your pub's figures.", "UNAUTHENTICATED", 401);
  const key = `business-summary:${identity.id}`;
  if (await isLimited(key, key, 30, 60_000, { read: true })) {
    return publicApiError("Too many requests, slow down.", "RATE_LIMITED", 429, { retryable: true });
  }
  const asked = new URL(request.url).searchParams.get("venueId")?.trim() ?? "";
  if (!asked || asked.length > VENUE_ID_MAX) return publicApiError("Choose a pub.", "INVALID_REQUEST", 400);
  const target = await resolveWritableVenueId(asked);
  if (!target.ok && target.status === 503) {
    return publicApiError(target.error, "STORE_UNAVAILABLE", 503, { retryable: true });
  }
  // A pub that does not exist answers like a pub somebody else runs.
  if (!target.ok || !(await venueOperatorsStore().isVerifiedOperator(identity.id, target.venueId))) {
    return publicApiError("Only an approved operator of this pub can see its figures.", "NOT_VERIFIED_OPERATOR", 403);
  }
  try {
    return jsonNoStore({ summary: await readBusinessSummary(target.venueId) });
  } catch (error) {
    log("error", "business.summary_failed", { error: error instanceof Error ? error.message : String(error) });
    return publicApiError("We could not load your figures just now.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}
