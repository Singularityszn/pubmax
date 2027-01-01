// Venue operator claims (Wayfinder 3.5) — the claim + verification seam.
//
//   POST { venueId, evidenceKind, evidenceNote }              → 201 { claim } (signed-in)
//   POST { action: "verify"|"reject"|"revoke", id, createdAt, note? }
//                                                             → 200 { ok }    (moderator)
//        409 when the claim changed after that createdAt was read
//   GET  ?venueId=…                                           → 200 { claim } (signed-in, own)
//   GET  ?state=pending|verified|rejected|revoked             → 200 { claims }(moderator)
//
// One VenueOperatorStore interface, two implementations (lib/venueOperatorsStore):
// Supabase (public.venue_operators) when env keys exist, process-memory otherwise.
//
// Boundaries (write-surface certification): the CREATE path is ACCOUNT-bound —
// account_id is the VERIFIED Supabase uid from the bearer JWT (callerAuthIdentity),
// never a body value; it is durably RATE LIMITED per account + hashed IP
// (rate_limit class). The moderator or the configured business account reviews claims.
// A hard durable write failure answers 503, never a fake success.
//
// NOT under the solo-operator SOCIAL freeze: an operator claim is venue-business
// content (a landlord asking to be verified), not a social post — see the PR body
// for the exemption stance. The freeze seam is deliberately not wired here.

import { claimReviewer, readBusinessClaims } from "@/lib/businessReview.server";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson, RequestBodyTooLargeError } from "@/lib/boundedRequest.server";
import { publicApiError } from "@/lib/apiError";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { comparisonPubs, isBusinessVenue } from "@/lib/comparisonPubs.server";
import { callerAuthIdentity } from "@/lib/authServer";
import { log } from "@/lib/log";
import { isLimited } from "@/lib/pintDrops";
import { assertServerEnv } from "@/lib/serverEnv";
import { clientIp, hashIp } from "@/lib/supabase";
import { readString } from "@/lib/textClean";
import {
  isOperatorVerificationState,
  toOperatorClaimDTO,
  validateOperatorClaim,
  type OperatorDecision,
} from "@/lib/venueOperators";
import { venueOperatorsStore } from "@/lib/venueOperatorsStore";

/** A moderator clears a queue a tap at a time, so this is per minute and wide. */
const MODERATION_WRITE_LIMIT = 60;

assertServerEnv();

// A genuine operator files a handful of claims (they might run a few pubs); more
// from one origin in the window is abuse. Durable per-account + hashed IP.
const CLAIM_LIMIT = 10;

// Moderator action → the verification state it sets.
const ACTION_STATE: Record<string, OperatorDecision> = {
  verify: "verified",
  reject: "rejected",
  revoke: "revoked",
};


export async function POST(request: Request): Promise<Response> {
  const addressKey = `venue-operators-claim-admission:${hashIp(clientIp(request))}`;
  if (await isLimited(addressKey, addressKey, 120, 60_000)) return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
  let body: Record<string, unknown> | null;
  try { body = await boundedJson(request) as Record<string, unknown> | null; }
  catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }
  if (!body) {
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }

  // ── Moderator decisions (verify / reject / revoke) ──────────────────────────
  const action = readString(body.action);
  if (action) {
    const decision = Object.hasOwn(ACTION_STATE, action) ? ACTION_STATE[action] : null;
    if (!decision) return publicApiError("Unknown action.", "INVALID_REQUEST", 400);
    const reviewer = await claimReviewer(request);
    if (!reviewer) return publicApiError("Not authorised.", "FORBIDDEN", 403);
    const moderatorKey = `venue-operator-claim-moderate:${hashIp(clientIp(request))}`;
    if (await isLimited(moderatorKey, moderatorKey, MODERATION_WRITE_LIMIT)) {
      return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
    }
    const id = readString(body.id);
    if (!id) return publicApiError("Claim not found.", "NOT_FOUND", 404);
    const createdAt = readString(body.createdAt);
    if (!createdAt || Number.isNaN(Date.parse(createdAt))) {
      return publicApiError("Refresh the claims, then decide.", "INVALID_REQUEST", 400);
    }
    try {
      const done = await venueOperatorsStore().setState(
        id,
        decision,
        createdAt,
        readString(body.note),
        reviewer.accountId,
      );
      return done
        ? jsonNoStore({ ok: true }, { status: 200 })
        : publicApiError("The claim changed. Refresh and review it again.", "CONFLICT", 409);
    } catch (err) {
      log("error", "venue_operators.set_state_failed", {
        route: "POST /api/venue-operators/claim",
        error: err instanceof Error ? err.message : String(err),
      });
      return publicApiError("Something went wrong. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
    }
  }

  // ── Create a claim (signed-in only) ─────────────────────────────────────────
  const identity = await callerAuthIdentity(request);
  if (!identity) {
    return publicApiError("Sign in to run a pub.", "UNAUTHENTICATED", 401);
  }

  const result = validateOperatorClaim(body, identity.id);
  if (!result.ok) {
    return publicApiError(result.error, "INVALID_CLAIM", 400);
  }

  // Durable per-account + hashed-IP rate limit (the certification boundary).
  const ipHash = hashIp(clientIp(request));
  const key = `venue-operator-claim:${identity.id}:${ipHash}`;
  if (await isLimited(key, key, CLAIM_LIMIT)) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
  }

  try {
    let { venueId } = result.fields;
    if (isNationalBaseVenueId(venueId)) {
      const [pub] = await comparisonPubs([venueId]);
      if (!pub || pub.status === "unavailable") {
        return publicApiError("We couldn't check this pub. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
      }
      if (!isBusinessVenue(pub)) return publicApiError("Choose a pub or bar.", "INVALID_CLAIM", 400);
      venueId = pub.canonicalId;
    }
    const claim = await venueOperatorsStore().claim({ ...result.fields, venueId });
    return jsonNoStore({ claim }, { status: 201 });
  } catch (err) {
    log("error", "venue_operators.claim_failed", {
      route: "POST /api/venue-operators/claim",
      error: err instanceof Error ? err.message : String(err),
    });
    return publicApiError("Something went wrong. Try again.", "STORE_UNAVAILABLE", 503, {
      retryable: true,
    });
  }
}

export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;

  // Review by state. The original moderator console omits the page.
  const state = params.get("state");
  if (state) {
    const reviewer = await claimReviewer(request);
    if (!reviewer) return publicApiError("Not authorised.", "FORBIDDEN", 403);
    if (!isOperatorVerificationState(state)) {
      return publicApiError("Unknown state.", "INVALID_REQUEST", 400);
    }
    const page = params.has("page") ? Number(params.get("page")) : null;
    if (page !== null && (!Number.isSafeInteger(page) || page < 0 || page > 1_000_000)) {
      return publicApiError("Unknown page.", "INVALID_REQUEST", 400);
    }
    try {
      return jsonNoStore(await readBusinessClaims(state, page, reviewer.accountId));
    } catch (err) {
      log("error", "venue_operators.list_review_failed", {
        route: "GET /api/venue-operators/claim",
        error: err instanceof Error ? err.message : String(err),
      });
      return publicApiError("Something went wrong. Try again.", "STORE_UNAVAILABLE", 503, { retryable: true });
    }
  }

  // Signed-in caller's OWN claim for a venue (drives the pending-state UI).
  const venueId = readString(params.get("venueId"));
  if (!venueId) {
    return publicApiError("Choose a place.", "INVALID_REQUEST", 400);
  }
  const identity = await callerAuthIdentity(request);
  if (!identity) {
    return publicApiError("Sign in to view your claim.", "UNAUTHENTICATED", 401);
  }
  const claim = await venueOperatorsStore().getForAccountVenue(identity.id, venueId);
  return jsonNoStore({ claim: claim ? toOperatorClaimDTO(claim) : null }, { status: 200 });
}
