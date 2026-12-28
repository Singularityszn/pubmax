// GET /api/business/pubs - the pubs the signed-in account runs, for PubMaxx for Business.

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { callerAuthIdentity } from "@/lib/authServer";
import { isBusinessAdmin } from "@/lib/businessReview.server";
import { readBusinessPubs } from "@/lib/businessPubs.server";
import { log } from "@/lib/log";
import { isLimited } from "@/lib/pintDrops";
import { assertServerEnv } from "@/lib/serverEnv";

assertServerEnv();

export async function GET(request: Request): Promise<Response> {
  const identity = await callerAuthIdentity(request);
  if (!identity) return publicApiError("Sign in to see your pubs.", "UNAUTHENTICATED", 401);
  const key = `business-pubs:${identity.id}`;
  if (await isLimited(key, key, 30, 60_000, { read: true })) {
    return publicApiError("Too many requests, slow down.", "RATE_LIMITED", 429, { retryable: true });
  }
  try {
    return jsonNoStore({ pubs: await readBusinessPubs(identity.id), canReviewClaims: isBusinessAdmin(identity.id) });
  } catch (error) {
    log("error", "business.pubs_failed", { error: error instanceof Error ? error.message : String(error) });
    return publicApiError("We could not load your pubs just now.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}
