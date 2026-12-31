import { jsonNoStore } from "@/lib/apiResponses";
import { planPresentationStore } from "@/lib/planPresentationStore";
import { GUEST_HOST_NAME } from "@/lib/guestPlan";
import { PLAN_HTTP_ONLY_SESSION } from "@/lib/planSessionCapability";
import { planSaveHost, type PlanSaveHost } from "@/lib/guestPlanHost.server";
import { boundedJson, RequestBodyTooLargeError } from "@/lib/boundedRequest.server";
import { publicApiError } from "@/lib/apiError";
import { callerUserId } from "@/lib/authServer";
import { parseCityId, DEFAULT_CITY_ID } from "@/lib/cities";
import { inferNightContext } from "@/lib/nightPlanning";
import { isLimited } from "@/lib/pintDrops";
import { cleanCreatePlan, cleanPlanAnchor } from "@/lib/plan";
import { closedStopLine, planStopResolver } from "@/lib/planRoute";
import { resolvePlanSelectedDrinkPriceEvidence } from "@/lib/planSelectedDrinkPriceEvidence.server";
import { cleanSelectedDrinkPriceEvidence } from "@/lib/planSelectedDrinkPriceEvidence";
import { claimPlanMembership } from "@/lib/planCrewIdentity";
import { createRequestHash, type PlanWriteError, planMemberIdentityResult, planRequestDigest, planStore, replayPlanCreation } from "@/lib/planStore";
import {
  readPlanGroundingClaimsV2,
  verifyAnchoredPlanGroundingProofV2,
  verifyPlanGroundingProof,
  wasPlanGroundedAtCreation,
  planGroundingRejectionError,
} from "@/lib/planGrounding.server";
import { planSigningPreflightResponse, planSigningUnavailableResponse } from "@/lib/planSigningHttp.server";
import { attachPlanMemberSession } from "@/lib/planMemberCapability";
import { PLAN_IDEMPOTENCY_ERROR, planMutationIdempotencyKey } from "@/lib/planMutationHttp";
import { cleanShortlistTitle, DEFAULT_PLAN_SHORTLIST_TITLE, PLAN_SHORTLIST_MAX } from "@/lib/planShortlist";
import { comparisonShortlistCandidates, comparisonShortlistIds, shortlistCandidates, shortlistFilters } from "@/lib/planShortlistCandidates.server";
import { shortlistWriteGate } from "@/lib/planShortlistHttp.server";
import { listOwnSavedPlans } from "@/lib/savedPlans.server";
import { assertServerEnv } from "@/lib/serverEnv";
import { clientIp, hashIp } from "@/lib/supabase";
import { planAcceptedEventTokens, planDraftSavedEventToken } from "@/lib/verifiedAnalytics.server";

assertServerEnv();

export async function GET(request: Request): Promise<Response> {
  const userId = await callerUserId(request);
  if (!userId) return publicApiError("Sign in to see your saved plans.", "UNAUTHENTICATED", 401);

  const offset = Number(new URL(request.url).searchParams.get("offset"));
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > 1_000_000) {
    return publicApiError("That page is unavailable.", "INVALID_REQUEST", 400);
  }
  const page = await listOwnSavedPlans(userId, offset);
  if (!page) return publicApiError("Saved plans are unavailable.", "STORE_UNAVAILABLE", 503, { retryable: true });
  return jsonNoStore(page, { headers: { "cache-control": "private, no-store" } });
}

function createEventTokens(input: {
  anchor: ReturnType<typeof cleanPlanAnchor>;
  anchorAnchored: boolean;
  createdAt: string;
  grounded: boolean;
  planId: string;
  routeReadyAt: string | null;
}): Record<string, string> {
  if (!input.grounded) {
    return { planDraftSaved: "", planAccepted: "", meaningfulCoreAction: "" };
  }
  if (input.anchor?.outcome === "anchor-only") {
    return {
      planDraftSaved: planDraftSavedEventToken({
        planId: input.planId,
        savedAt: input.createdAt,
        source: input.anchor.source,
      }),
      planAccepted: "",
      meaningfulCoreAction: "",
    };
  }
  return {
    planDraftSaved: "",
    ...planAcceptedEventTokens({
      planId: input.planId,
      acceptedAt: input.routeReadyAt ?? input.createdAt,
      anchored: input.anchorAnchored,
      source: input.anchor?.source ?? "direct-plan",
    }),
  };
}

/**
 * A saved Plan's host seat belongs to the verified account. A failed claim is a
 * retryable refusal with no capability: the same request key replays the Plan
 * and claims the seat again, so no Plan is handed out without its host. With no
 * account the seat stays unclaimed, and its cookie is the only way to change the Plan.
 */
async function hostSession(
  request: Request,
  host: PlanSaveHost,
  planId: string,
  memberToken: string,
  created: Response,
): Promise<Response> {
  if (!host.userId) return attachPlanMemberSession(created, request, planId, memberToken);
  const identity = await planMemberIdentityResult(planId, memberToken);
  const claim = identity.ok && identity.identity
    ? await claimPlanMembership(planId, identity.identity.memberId, host.userId)
    : "error";
  if (claim === "claimed" || claim === "already_claimed") return attachPlanMemberSession(created, request, planId, memberToken);
  if (claim === "conflict") {
    return publicApiError("That request key was already used for a different Plan.", "PLAN_IDEMPOTENCY_CONFLICT", 409);
  }
  return publicApiError("Could not create the Plan.", "PLAN_CREATE_UNAVAILABLE", 503, { retryable: true });
}

function parseShortlistInput(input: unknown, startTime: unknown) {
  const body = input as { filters?: string; venueIds?: unknown[]; comparisonVenueIds?: unknown; budgetLimitPence?: unknown } | null;
  const comparison = body?.comparisonVenueIds === undefined ? null : comparisonShortlistIds(body.comparisonVenueIds);
  const ids = comparison ?? body?.venueIds;
  const budget = body?.budgetLimitPence;
  const filters = typeof body?.filters === "string" && body.filters.length <= 512
    ? shortlistFilters(new URLSearchParams(body.filters)) : null;
  if ((body?.comparisonVenueIds !== undefined && (!comparison || body.filters !== undefined || body.venueIds !== undefined || budget != null))
      || (!comparison && !filters) || !Array.isArray(ids) || ids.length < 1 || ids.length > PLAN_SHORTLIST_MAX
      || !ids.every((id): id is string => typeof id === "string") || new Set(ids).size !== ids.length
      || typeof startTime !== "string" || !Number.isFinite(Date.parse(startTime))) return null;
  return { body, comparison, ids, budget, filters, startTime };
}

async function createShortlist(
  request: Request,
  host: PlanSaveHost,
  input: unknown,
  startTime: unknown,
  rawTitle: unknown,
  idempotencyKey: string,
): Promise<Response> {
  const refusal = await shortlistWriteGate(request, "create");
  if (refusal) return refusal;
  const parsed = parseShortlistInput(input, startTime);
  if (!parsed) {
    return publicApiError("Choose up to three listed pubs.", "INVALID_REQUEST", 400);
  }
  const { body, comparison, ids, budget, filters, startTime: validStartTime } = parsed;
  if (budget != null && (typeof budget !== "number" || !Number.isInteger(budget) || budget < 500 || budget > 50_000)) {
    return publicApiError("Enter an outing budget between £5 and £500 per person.", "INVALID_REQUEST", 400);
  }
  if (rawTitle !== undefined && typeof rawTitle !== "string") {
    return publicApiError("Enter a name for your night.", "INVALID_REQUEST", 400);
  }
  const title = cleanShortlistTitle(rawTitle);
  const requestHash = planRequestDigest({
    shortlist: comparison ? { comparisonVenueIds: ids } : { filters: body?.filters, venueIds: ids, budgetLimitPence: budget ?? null }, startTime: validStartTime,
    // Keep the original request hash for unnamed shortlists that can still be retried.
    ...(title !== DEFAULT_PLAN_SHORTLIST_TITLE ? { title } : {}),
  });
  let created = await replayPlanCreation(idempotencyKey, requestHash);
  if (!created) {
    let suggested;
    try {
      suggested = comparison ? await comparisonShortlistCandidates(comparison) : await shortlistCandidates(filters!);
    } catch {
      return publicApiError("Could not check the listings. Try again.", "UNAVAILABLE", 503);
    }
    const options = suggested.filter((option) => ids.includes(option.venueId));
    if (options.length !== ids.length) {
      return publicApiError("Some options have changed. Find pubs again.", "CONFLICT", 409);
    }
    const fixture = options[0]?.screening?.fixture;
    const context = filters ? { ...inferNightContext("evening").context, nightArea: filters.area.slug, budgetLimitPence: budget ?? null } : undefined;
    created = await planStore().create(
      { title: title === DEFAULT_PLAN_SHORTLIST_TITLE ? fixture?.title ?? title : title, creatorName: host.displayName, startTime: fixture?.kickoff ?? validStartTime, stops: options, ...(context ? { context } : {}) },
      { idempotencyKey, shortlist: { options, requestHash } },
    );
  }
  if (!created.ok) {
    if (created.error === "invalid") return publicApiError("Could not read the shortlist.", "INVALID_REQUEST", 400);
    if (created.error === "conflict") return publicApiError("This request key was used for a different shortlist.", "CONFLICT", 409);
    return publicApiError("Could not create the shortlist. Try again.", "UNAVAILABLE", 503, { retryable: true });
  }
  const planId = created.plan.plan.id;
  return hostSession(request, host, planId, created.memberToken, jsonNoStore({ planId, created: created.created }, { status: 201 }));
}

export async function POST(request: Request): Promise<Response> {
  const limiterKey = `plan-create:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey, undefined, undefined, { failClosed: true })) {
    return publicApiError("Too many Plans, slow down.", "PLAN_CREATE_RATE_LIMITED", 429, { retryable: true });
  }
  const saver = await planSaveHost(request);
  if ("response" in saver) return saver.response;
  return saver.host.settle(await createPlan(request, saver.host));
}

async function createPlan(request: Request, host: PlanSaveHost): Promise<Response> {
  let body: Record<string, unknown>;
  try {
    body = await boundedJson(request) as Record<string, unknown>;
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }
  const idempotencyKey = planMutationIdempotencyKey(request, body);
  if (!idempotencyKey) return publicApiError(PLAN_IDEMPOTENCY_ERROR.error, PLAN_IDEMPOTENCY_ERROR.code, 400);
  const signingUnavailable = planSigningPreflightResponse();
  if (signingUnavailable) return signingUnavailable;
  if ("checkSave" in body) {
    const saved = body.checkSave;
    if (!saved || typeof saved !== "object" || Array.isArray(saved)) return publicApiError("Invalid save.", "INVALID_REQUEST", 400);
    return await host.refusal(idempotencyKey) ?? createClassicPlan(request, host, saved as Record<string, unknown>, idempotencyKey, true);
  }
  if (!("shortlist" in body)) return await host.refusal(idempotencyKey) ?? createClassicPlan(request, host, body, idempotencyKey);
  if (!host.userId) return publicApiError("Sign in to start a vote.", "UNAUTHENTICATED", 401);
  return createShortlist(request, host, body.shortlist, body.startTime, body.title, idempotencyKey);
}

function classicPlanError(error: PlanWriteError) {
  if (error === "invalid") return publicApiError("Add a start time, your name, and at least one venue.", "PLAN_CREATE_INVALID", 400);
  if (error === "conflict") return publicApiError("That request key was already used for a different Plan.", "PLAN_IDEMPOTENCY_CONFLICT", 409);
  return publicApiError("Could not create the Plan.", "PLAN_CREATE_UNAVAILABLE", 503, { retryable: error === "error" });
}

async function createClassicPlan(
  request: Request,
  host: PlanSaveHost,
  body: Record<string, unknown>,
  idempotencyKey: string,
  checkOnly = false,
): Promise<Response> {
  const rawCity = typeof body.cityId === "string" ? body.cityId : undefined;
  const cityId = rawCity ? parseCityId(rawCity) : DEFAULT_CITY_ID;
  if (!cityId) return publicApiError("Choose a listed city.", "CITY_INVALID", 400);
  const submittedStops = Array.isArray(body.stops) ? body.stops : [];
  if (body.mysteryEnabled !== undefined && (typeof body.mysteryEnabled !== "boolean" || (body.mysteryEnabled && submittedStops.length < 2))) {
    return publicApiError("Choose at least two stops for a mystery night.", "PLAN_MYSTERY_INVALID", 400);
  }
  const resolveStop = await planStopResolver(cityId, submittedStops).catch(() => null);
  if (!resolveStop) return publicApiError("Could not check the pubs. Try again.", "UNAVAILABLE", 503, { retryable: true });
  const resolvedStops = submittedStops.map((raw) => resolveStop(raw));
  if (resolvedStops.some((stop) => stop === null)) {
    return publicApiError(closedStopLine(submittedStops) ?? "Choose listed venues.", "PLAN_VENUES_INVALID", 400);
  }
  const idempotencyStops = (resolvedStops as NonNullable<(typeof resolvedStops)[number]>[]).map((stop, position) => {
    const raw = submittedStops[position];
    const hint = cleanSelectedDrinkPriceEvidence(
      raw && typeof raw === "object" ? (raw as Record<string, unknown>).selectedDrinkPriceEvidence : null,
    );
    return { ...stop, ...(hint ? { selectedDrinkPriceEvidence: hint } : {}) };
  });
  const stops = await resolvePlanSelectedDrinkPriceEvidence(
    resolvedStops as NonNullable<(typeof resolvedStops)[number]>[], submittedStops, body.context,
  );
  const acceptedVenueIds = stops.flatMap((stop) => stop ? [stop.venueId] : []);
  const groundingProofDigest = typeof body.groundingProof === "string" && body.groundingProof
    ? planRequestDigest(body.groundingProof)
    : undefined;
  const anchorSupplied = Object.prototype.hasOwnProperty.call(body, "anchor");
  const anchor = cleanPlanAnchor(body.anchor);
  if (anchorSupplied && !anchor) {
    return publicApiError("Include the accepted pub and where it came from.", "PLAN_ANCHOR_INVALID", 422);
  }
  if (!anchor && readPlanGroundingClaimsV2(body.groundingProof)) {
    return publicApiError("Include the accepted pub for this route.", "PLAN_ANCHOR_REQUIRED", 422);
  }
  let anchorAnchored = false;
  let anchorGrounded = false;
  if (anchor) {
    if (acceptedVenueIds[0] !== anchor.venueId) {
      return publicApiError("That saved pub does not match this plan.", "PLAN_ANCHOR_VENUE_MISMATCH", 422);
    }
    const verdict = verifyAnchoredPlanGroundingProofV2(body.groundingProof, acceptedVenueIds, idempotencyKey);
    if (!verdict.ok) {
      if (verdict.reason !== "missing" && verdict.reason !== "route-mismatch") {
        const mapped = planGroundingRejectionError(verdict.reason);
        return publicApiError(mapped.message, mapped.code, 422);
      }
    } else {
      if (verdict.outcome !== anchor.outcome) {
        return publicApiError("That saved route does not match this plan.", "PLAN_ANCHOR_OUTCOME_MISMATCH", 422);
      }
      if (verdict.anchorVenueId !== anchor.venueId) {
        return publicApiError("That saved pub does not match this plan.", "PLAN_ANCHOR_VENUE_MISMATCH", 422);
      }
      if (verdict.anchorSource !== anchor.source) {
        return publicApiError("That pub came from somewhere else than this plan says.", "PLAN_ANCHOR_SOURCE_MISMATCH", 422);
      }
      anchorAnchored = verdict.anchored;
      anchorGrounded = true;
    }
  }
  const input = { ...body, stops, creatorName: host.displayName };
  const options = { ...host.idempotency(idempotencyKey), idempotencyStops, ...(groundingProofDigest ? { groundingProofDigest } : {}),
    ...(anchor ? { anchor } : {}), ...(body.mysteryEnabled && { mysteryEnabled: true as const }) };
  // The meeting may already have started. A receipt lookup must never make a late Plan.
  const clean = checkOnly || host.guestReplayKey ? cleanCreatePlan(input) : null;
  const claimed = clean && host.userId && host.guestReplayKey
    ? await replayPlanCreation(host.guestReplayKey(idempotencyKey), createRequestHash(clean, {
        ...options, idempotencyCreator: GUEST_HOST_NAME,
      }), host.userId)
    : null;
  const result = claimed ?? (checkOnly
    ? clean && await replayPlanCreation(options.idempotencyKey, createRequestHash(clean, options))
    : await planStore().create(input, options));
  if (!result) return publicApiError("No matching save was found in this browser.", "PLAN_SAVE_MISSING", 404);
  if (!result.ok) return classicPlanError(result.error);
  // A retried save must never undo a later change by the host.
  const presentation = !options.mysteryEnabled ? null : result.created && !checkOnly
    ? await planPresentationStore.set(result.plan.plan.id, result.memberToken, {
        mysteryEnabled: true, expectedRouteRevision: Number(result.plan.plan.routeRevision ?? 1),
      })
    : await planPresentationStore.read(result.plan.plan.id, result.memberToken);
  const grounded = anchor
    ? anchorGrounded
    : result.created
      ? verifyPlanGroundingProof(body.groundingProof, acceptedVenueIds, idempotencyKey)
      : wasPlanGroundedAtCreation(
          body.groundingProof,
          acceptedVenueIds,
          idempotencyKey,
          result.plan.plan.createdAt,
        );
  let eventTokens: Record<string, string>;
  try {
    eventTokens = createEventTokens({
      anchor,
      anchorAnchored,
      createdAt: result.plan.plan.createdAt,
      grounded,
      planId: result.plan.plan.id,
      routeReadyAt: result.plan.plan.routeReadyAt ?? null,
    });
  } catch (error) {
    const unavailable = planSigningUnavailableResponse(error);
    if (unavailable) return unavailable;
    throw error;
  }
  return hostSession(
    request,
    host,
    result.plan.plan.id,
    result.memberToken,
    jsonNoStore({
      plan: result.plan,
      memberToken: claimed ? PLAN_HTTP_ONLY_SESSION : host.bodyToken(result.memberToken),
      ...(presentation && { mysteryEnabled: presentation.ok && presentation.mysteryEnabled }),
      role: result.role,
      created: result.created,
      // The signature binds the accepted venue ids to a server-generated
      // candidate set. Client grounding flags and edited proofs are ignored.
      grounded,
      eventTokens,
    }, { status: 201 }),
  );
}
