// Operator proposals (Wayfinder 3.5) — the propose + review seam.
//
//   POST { venueId, type, payload }                    → 201 { proposal } (verified operator)
//        a price the pub sent and we have not decided → 409 PRICE_BEING_CHECKED
//        A deal the pub dated for one day is published at once and comes back `accepted`
//        (ADR 0011, 27 December 2026 amendment). Everything else comes back `pending`.
//   POST { action: "accept", id, note? }               → 200 { ok, materialized, fact } (moderator)
//   POST { action: "decline", id, note? }              → 200 { ok }              (moderator)
//   GET  ?status=pending|accepted|declined             → 200 { proposals }       (moderator; each with the pub's name)
//        The pending queue also carries each deal a pub published itself that is on now or to come.
//
// Moderation storage, status guards and failure responses are documented in
// docs/WRITE_SURFACE_CERTIFICATION.md#appapioperator-proposals--reviewed-operator-proposals-route-69.
//
// Boundaries (write-surface certification): the CREATE path is ACCOUNT + a narrow
// CAPABILITY — account_id is the VERIFIED Supabase uid (callerAuthIdentity), and
// the caller must ALREADY be a VERIFIED operator of the venue
// (venueOperatorsStore().isVerifiedOperator) or the proposal is refused 403; it is
// durably RATE LIMITED per account + hashed IP (rate_limit class). accept/decline
// require the admin token (isModerator — moderator class). A hard durable write
// failure answers 503.
//
// Only dated deals bypass review. Openings wait for a moderator.
// An accepted proposal becomes a served fact only as a `FactSource` of
// authority `operator` (rank 0, factClaims.acceptedProposalFactSource): additive,
// attributed evidence that surfaces as a conflict, never a silent overwrite.
// An accepted drink price also becomes the pub's own report in the community
// price store, which the map reads (lib/savePubPint.server.ts, ADR 0010).
//
// NOT under the solo-operator SOCIAL freeze: an operator proposal is venue-business
// content, not a social post — see the PR body for the exemption stance.

import { isModerator } from "@/lib/adminAuth";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson, RequestBodyTooLargeError } from "@/lib/boundedRequest.server";
import { publicApiError } from "@/lib/apiError";
import { callerAuthIdentity } from "@/lib/authServer";
import { correctionPrice, priceIsBeingChecked } from "@/lib/businessPrices";
import { acceptedProposalFactSource } from "@/lib/factClaims";
import { log } from "@/lib/log";
import { OPENING_PREFIX, openingPayload } from "@/lib/pubOpenings";
import { operatorServiceDay, toPublicOperatorFact } from "@/lib/operatorFacts";
import {
  isOperatorProposalStatus,
  proposalServedValue,
  PUB_PUBLISHED_NOTE,
  publishesAtOnce,
  toOperatorProposalDTO,
  validateOperatorProposal,
  type OperatorProposalDTO,
  type OperatorProposalFields,
} from "@/lib/operatorProposals";
import { operatorProposalsStore } from "@/lib/operatorProposalsStore";
import { isLimited } from "@/lib/pintDrops";
import { savePubPint } from "@/lib/savePubPint.server";
import { assertServerEnv } from "@/lib/serverEnv";
import { clientIp, hashIp } from "@/lib/supabase";
import { cleanText, readString } from "@/lib/textClean";
import { matchFixtures, screeningEvent } from "@/lib/sport/matchDay.server";
import { venueNameReader } from "@/lib/venueNameReader.server";
import { venueOperatorsStore } from "@/lib/venueOperatorsStore";

assertServerEnv();

const PROPOSAL_LIMIT = 20;
/** A decline's reason is shown to the pub, so it stays one short line. */
const MAX_DECISION_NOTE = 200;

/**
 * Keep what the pub sent. Its own dated deal then goes out through the same accept a moderator makes.
 * A deal that does not publish stays in review.
 */
async function fileProposal(fields: OperatorProposalFields): Promise<OperatorProposalDTO> {
  const store = operatorProposalsStore();
  const proposal = await store.create(fields);
  if (!publishesAtOnce(fields)) return proposal;
  try {
    const decided = await store.decide(proposal.id, "accepted", PUB_PUBLISHED_NOTE);
    if (decided.outcome === "accepted") return toOperatorProposalDTO(decided.proposal);
  } catch (err) {
    log("error", "operator_proposals.publish_failed", {
      route: "POST /api/operator-proposals",
      error: err instanceof Error ? err.message : String(err),
    });
  }
  return proposal;
}

function decisionNote(value: unknown): string | undefined {
  return cleanText(value, MAX_DECISION_NOTE) || undefined;
}


export async function POST(request: Request): Promise<Response> {
  const addressKey = `operator-proposals-admission:${hashIp(clientIp(request))}`;
  if (await isLimited(addressKey, addressKey, 120, 60_000)) return publicApiError("Too many requests, slow down.", "RATE_LIMITED", 429, { retryable: true });
  let body: Record<string, unknown> | null;
  try { body = await boundedJson(request) as Record<string, unknown> | null; }
  catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }
  if (!body) {
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }

  // ── Moderator decisions (accept / decline) ──────────────────────────────────
  const action = readString(body.action);
  if (action === "accept" || action === "decline") {
    if (!isModerator(request)) return publicApiError("Not authorised.", "FORBIDDEN", 403);
    const id = readString(body.id);
    if (!id) return publicApiError("Proposal not found.", "NOT_FOUND", 404);
    const note = decisionNote(body.note);
    try {
      const status = action === "accept" ? "accepted" : "declined";
      const result = await operatorProposalsStore().decide(id, status, note);
      if (result.outcome === "missing") {
        return publicApiError("Proposal not found.", "NOT_FOUND", 404);
      }
      const decided = result.outcome === "accepted" ? result.proposal : await operatorProposalsStore().find(id);
      const pricedVenueId = decided?.type === "correction" && correctionPrice(decided.payload, decided.venueId) !== null ? decided.venueId : null;
      // The same decision again finishes a price that did not save the first time.
      if (result.outcome === "conflict" && (!pricedVenueId || decided?.status !== status)) {
        return publicApiError("This proposal was already decided.", "CONFLICT", 409);
      }
      if (pricedVenueId) await savePubPint(pricedVenueId);
      if (result.outcome !== "accepted") return jsonNoStore({ ok: true }, { status: 200 });
      const { proposal, fact } = result;
      const acceptedAt = Date.parse(fact.publishedAt);

      const materialized = acceptedProposalFactSource({
        value: proposalServedValue(proposal),
        acceptedAt,
        publisher: `operator:${proposal.accountId}`,
      });
      return jsonNoStore(
        { ok: true, materialized, fact: toPublicOperatorFact(fact) },
        { status: 200 },
      );
    } catch (err) {
      log("error", "operator_proposals.decision_failed", {
        route: "POST /api/operator-proposals",
        error: err instanceof Error ? err.message : String(err),
      });
      return publicApiError("Storage is unavailable.", "STORE_UNAVAILABLE", 503, { retryable: true });
    }
  }

  return submitProposal(request, body);
}

async function submitProposal(request: Request, body: Record<string, unknown>): Promise<Response> {
  // ── Create a proposal (verified operator only) ──────────────────────────────
  const identity = await callerAuthIdentity(request);
  if (!identity) {
    return publicApiError("Sign in to propose an update.", "UNAUTHENTICATED", 401);
  }

  const venueId = readString(body.venueId);
  if (!venueId || venueId.length > 120) return publicApiError("Choose a venue.", "INVALID_PROPOSAL", 400);

  // Capability gate: the caller must be a VERIFIED operator of THIS venue. An
  // unverified or rejected/revoked claim cannot propose (fail-closed on a storage
  // wobble — isVerifiedOperator returns false).
  const verified = await venueOperatorsStore().isVerifiedOperator(
    identity.id,
    venueId,
  );
  if (!verified) {
    return publicApiError(
      "Only an approved operator of this venue can propose an update.",
      "NOT_VERIFIED_OPERATOR",
      403,
    );
  }

  // Durable per-account + hashed-IP rate limit (the certification boundary).
  const ipHash = hashIp(clientIp(request));
  const key = `operator-proposal:${identity.id}:${ipHash}`;
  if (await isLimited(key, key, PROPOSAL_LIMIT)) {
    return publicApiError("Too many proposals, slow down.", "RATE_LIMITED", 429, { retryable: true });
  }

  try {
    let fixture;
    if ("screening" in body) {
      fixture = (await matchFixtures()).find((item) => item.key === body.screening);
      if (!fixture) return publicApiError("Choose an upcoming fixture.", "INVALID_PROPOSAL", 400);
    }
    const opening = body.opening && typeof body.opening === "object" ? openingPayload(body.opening, Date.now()) : null;
    if ("opening" in body && (!opening || fixture)) {
      return publicApiError("Choose a future time in the next seven days, seats and any room fee.", "INVALID_PROPOSAL", 400);
    }
    const input = opening ? { venueId, type: "offer", payload: opening } : fixture ? { venueId, type: "event", payload: screeningEvent(fixture) } : body;
    const result = validateOperatorProposal(input, identity.id);
    if (!result.ok) return publicApiError(result.error, "INVALID_PROPOSAL", 400);
    if (!opening && result.fields.payload.body?.startsWith(OPENING_PREFIX)) {
      return publicApiError("Use the table or private room form to confirm an opening.", "INVALID_PROPOSAL", 400);
    }
    if (fixture) result.fields.payload.screening = fixture.key;
    // A second send of a price we are still checking would give the moderator two cards for one price.
    if (result.fields.type === "correction"
      && priceIsBeingChecked(await operatorProposalsStore().listCorrectionsForVenue(venueId), result.fields.payload, venueId)) {
      return publicApiError("We’re already checking that price.", "PRICE_BEING_CHECKED", 409);
    }
    return jsonNoStore({ proposal: opening ? await operatorProposalsStore().create(result.fields) : await fileProposal(result.fields) }, { status: 201 });
  } catch (err) {
    log("error", "operator_proposals.create_failed", {
      route: "POST /api/operator-proposals",
      error: err instanceof Error ? err.message : String(err),
    });
    return publicApiError("Storage is unavailable. Try again shortly.", "STORE_UNAVAILABLE", 503, {
      retryable: true,
    });
  }
}

export async function GET(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const status = params.get("status");
  if (!status) {
    return publicApiError("Choose a status.", "INVALID_REQUEST", 400);
  }
  if (!isModerator(request)) return publicApiError("Not authorised.", "FORBIDDEN", 403);
  if (!isOperatorProposalStatus(status)) {
    return publicApiError("Unknown status.", "INVALID_REQUEST", 400);
  }
  try {
    const nameOf = venueNameReader();
    const store = operatorProposalsStore();
    const [live, queue] = await Promise.all([
      status === "pending" ? store.listPublishedDeals(operatorServiceDay(Date.now())) : [],
      store.listForReview(status),
    ]);
    const proposals = await Promise.all([...live, ...queue]
      .map(async (proposal) => ({ ...proposal, venueName: await nameOf(proposal.venueId) })));
    return jsonNoStore({ proposals }, { status: 200 });
  } catch (err) {
    log("error", "operator_proposals.list_review_failed", {
      route: "GET /api/operator-proposals",
      error: err instanceof Error ? err.message : String(err),
    });
    return publicApiError("Storage is unavailable.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}
