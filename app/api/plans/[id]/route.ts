import { boundedJson, RequestBodyTooLargeError, requireJsonObject } from "@/lib/boundedRequest.server";
import { jsonNoStore } from "@/lib/apiResponses";
import { clientIp, hashIp } from "@/lib/supabase";
import { isLimited } from "@/lib/pintDrops";
import { publicApiError } from "@/lib/apiError";
import { isPlanId, PLANNED_NIGHT_STATUSES, type PlanState, type PlanStopDTO } from "@/lib/plan";
import { cleanNightContext, cleanPlanEditDetails } from "@/lib/nightPlanning";
import {
  readPlanGroundingClaims,
  verifyAnchoredPlanGroundingProofV2,
  planGroundingRejectionError,
} from "@/lib/planGrounding.server";
import { deferPlanEditNotice } from "@/lib/planCrewAlerts.server";
import { readOwnedNightReceipt, type OwnedNightReceiptRead } from "@/lib/nightReceipt.server";
import { planSigningUnavailableResponse } from "@/lib/planSigningHttp.server";
import { resolvePlanProjection } from "@/lib/planPrivacyBoundary.server";
import { canonicalPlanRoute, closedStopLine, pastClosedStops, startStopChanged } from "@/lib/planRoute";
import { planCollaborationStore } from "@/lib/planCollaborationStore";
import { planInviteToken, planStateResult, planStore, type PlanWriteError } from "@/lib/planStore";
import { planSeatToken } from "@/lib/planSeatAccount.server";
import { cancelRepeat } from "@/lib/cancelRepeat.server";
import { assertServerEnv } from "@/lib/serverEnv";
import { planAcceptedEventTokens } from "@/lib/verifiedAnalytics.server";
import { resolvePlanSelectedDrinkPriceEvidence } from "@/lib/planSelectedDrinkPriceEvidence.server";
import { withListedStopPints } from "@/lib/planStopListedPint.server";
import { canVisitLaterPub } from "@/lib/vibesMeetings.server";
import { isPlanStopCount, PLAN_STOP_COUNT_RANGE_SENTENCE } from "@/lib/planStopCount";
import { withPlanRequestReads } from "@/lib/planRequestReads.server";

assertServerEnv();
type Context = { params: Promise<{ id: string }> };

type AnchoredUpgrade = { done: Response } | { groundedUpgrade: boolean; upgradeAnchored: boolean };

/**
 * Gate a route replacement as a grounded upgrade. Only a stops replacement
 * carrying a valid V2 proof over the exact new order becomes a grounded
 * upgrade; every proof failure returns a 422 the caller forwards.
 */
function checkAnchoredUpgrade(
  stops: PlanStopDTO[] | null | undefined,
  rawProof: unknown,
  rawOperationKey: unknown,
): AnchoredUpgrade {
  const groundingProof = typeof rawProof === "string" ? rawProof : null;
  const operationKey = typeof rawOperationKey === "string" && rawOperationKey.trim().length >= 8 && rawOperationKey.trim().length <= 120
    ? rawOperationKey.trim()
    : null;
  if (!stops || !groundingProof || !operationKey) {
    return { groundedUpgrade: false, upgradeAnchored: false };
  }
  const routeVenueIds = stops.map((stop) => stop.venueId);
  // A legacy V1 creation proof is not an upgrade claim. V1 was only ever minted
  // for unanchored creation, so a caller replaying its own create proof onto a
  // route replacement is not asking to be upgraded, and answering it with the
  // V2 "your proof is malformed" 422 would refuse a save that main allowed.
  // Only OUR signature can reach this branch, so a forged or tampered proof
  // still falls through to the strict V2 verification below.
  if (readPlanGroundingClaims(groundingProof, routeVenueIds, operationKey)) {
    return { groundedUpgrade: false, upgradeAnchored: false };
  }
  const verdict = verifyAnchoredPlanGroundingProofV2(groundingProof, routeVenueIds, operationKey);
  if (!verdict.ok) {
    const mapped = planGroundingRejectionError(verdict.reason);
    return { done: publicApiError(mapped.message, mapped.code, 422) };
  }
  if (verdict.outcome !== "route") {
    return { done: publicApiError(`Save ${PLAN_STOP_COUNT_RANGE_SENTENCE} route stops before continuing.`, "PLAN_ANCHOR_OUTCOME_MISMATCH", 422) };
  }
  return { groundedUpgrade: true, upgradeAnchored: verdict.anchored };
}

/** Map a Plan update failure onto its public HTTP envelope. */
function planUpdateError(error: PlanWriteError): Response {
  const unavailable = error === "error";
  return publicApiError(
    error === "forbidden" ? "You can't change this plan." : error === "conflict" ? "That route has changed. Refresh and try again." : unavailable ? "Plans aren't working right now. Try again." : "Could not update the Plan.",
    unavailable ? "PLAN_UPDATE_UNAVAILABLE" : error === "forbidden" ? "PLAN_UPDATE_FORBIDDEN" : error === "not_found" ? "PLAN_NOT_FOUND" : error === "conflict" ? "PLAN_ROUTE_CONFLICT" : "PLAN_UPDATE_INVALID",
    unavailable ? 503 : error === "forbidden" ? 403 : error === "not_found" ? 404 : error === "conflict" ? 409 : 400,
    { retryable: unavailable || error === "conflict" },
  );
}

/** Emit the once-per-Plan plan_accepted tokens alongside the upgraded state. */
async function acceptedUpgradeResponse(planId: string, state: PlanState, anchored: boolean): Promise<Response> {
  try {
    const eventTokens = planAcceptedEventTokens({
      planId,
      acceptedAt: state.plan.routeReadyAt ?? state.plan.createdAt,
      anchored,
      source: state.plan.anchorSource ?? "direct-plan",
    });
    return jsonNoStore({ ...(await withListedStopPints(state)), eventTokens });
  } catch (error) {
    const unavailable = planSigningUnavailableResponse(error);
    if (unavailable) return unavailable;
    throw error;
  }
}

async function safeVibeTally(id: string) {
  try {
    const result = await planCollaborationStore().vibeTally(id);
    return result.ok ? result.tally : null;
  } catch {
    return null;
  }
}

/** Map the owner's receipt read onto the envelope. Every refusal is one answer. */
function nightReceiptResponse(read: OwnedNightReceiptRead): Response {
  if (read.status === "unavailable") {
    return publicApiError("Plans aren't working right now. Try again.", "PLAN_RECEIPT_UNAVAILABLE", 503, { retryable: true });
  }
  if (read.status === "refused") return publicApiError("That receipt is private.", "PLAN_RECEIPT_FORBIDDEN", 403);
  return jsonNoStore({ receipt: read.receipt });
}

export const GET = withPlanRequestReads(async (request: Request, context: Context): Promise<Response> => {
  const { id } = await context.params;
  if (!isPlanId(id)) return publicApiError("That plan doesn't exist.", "PLAN_NOT_FOUND", 404);
  const view = new URL(request.url).searchParams.get("view");
  if (view !== null) {
    if (view !== "receipt") return publicApiError("That Plan view doesn't exist.", "PLAN_VIEW_INVALID", 400);
    return nightReceiptResponse(await readOwnedNightReceipt(request, id));
  }
  // The tally does not wait for the Plan. It is used only once the Plan is found.
  const [lookup, vibeTally] = await Promise.all([planStateResult(id), safeVibeTally(id)]);
  if (!lookup.ok) return publicApiError("Plans aren't working right now. Try again.", "PLAN_STORE_UNAVAILABLE", 503, { retryable: true });
  if (!lookup.plan) return publicApiError("That plan doesn't exist.", "PLAN_NOT_FOUND", 404);
  // §4.10: a valid host/guest capability gets the raw PlanState it always did;
  // everyone else gets the redacted preview. The capability is the WHOLE
  // question and there is no second one.
  const projection = await resolvePlanProjection({ request, planId: id, state: lookup.plan, vibeTally, accountless: "plan-read" });
  if ("response" in projection) return projection.response;
  if (projection.visibility !== "member") return jsonNoStore(projection);
  const [invite, state] = await Promise.all([planInviteToken(id), withListedStopPints(projection.state)]);
  return jsonNoStore({ ...state, inviteToken: invite.ok ? invite.inviteToken : null }, { status: 200 });
});

export async function PATCH(request: Request, context: Context): Promise<Response> {
  const limiterKey = `plan-update:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey, 30)) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
  }

  const { id } = await context.params;
  if (!isPlanId(id)) return publicApiError("That plan doesn't exist.", "PLAN_NOT_FOUND", 404);
  let body: Record<string, unknown>;
  try {
    body = requireJsonObject(await boundedJson(request));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }
  if ("cancelRepeat" in body) return cancelRepeat(request, id, body);
  const status = typeof body.status === "string" && (PLANNED_NIGHT_STATUSES as readonly string[]).includes(body.status) ? body.status as typeof PLANNED_NIGHT_STATUSES[number] : undefined;
  const nightContext = body.context === undefined ? undefined : cleanNightContext(body.context);
  const editDetails = body.planDetails === undefined ? undefined : cleanPlanEditDetails(body.planDetails);
  const hasStops = body.stops !== undefined;
  const expectedRouteRevision = typeof body.expectedRouteRevision === "number" && Number.isInteger(body.expectedRouteRevision) && body.expectedRouteRevision > 0 ? body.expectedRouteRevision : undefined;
  if (body.context !== undefined && !nightContext) return publicApiError("Add valid Plan details.", "NIGHT_CONTEXT_INVALID", 400);
  if (body.planDetails !== undefined && !editDetails) return publicApiError("Add a valid crawl name, start time and note.", "PLAN_DETAILS_INVALID", 400);
  if (editDetails && expectedRouteRevision === undefined) return publicApiError("Refresh the route before saving crawl details.", "PLAN_ROUTE_REVISION_REQUIRED", 400);
  if (!hasStops && !status && !nightContext && !editDetails) return publicApiError("Choose what to update.", "PLAN_UPDATE_INVALID", 400);
  const seat = await planSeatToken(request, id, body.memberToken, { accountless: "plan-edit" });
  if ("response" in seat) return seat.response;
  let current: PlanState | null = null;
  if (hasStops || editDetails || nightContext) {
    const read = await planStateResult(id);
    if (!read.ok) return publicApiError("Plans aren't working right now. Try again.", "PLAN_STORE_UNAVAILABLE", 503, { retryable: true });
    if (!read.plan) return publicApiError("That plan doesn't exist.", "PLAN_NOT_FOUND", 404);
    current = read.plan;
    if (editDetails && Number(current.plan.routeRevision ?? 1) !== expectedRouteRevision) {
      return planUpdateError("conflict");
    }
  }
  const past = hasStops && current && seat.identity ? pastClosedStops(current, editDetails?.startTime) : [];
  const canonicalStops = hasStops ? await canonicalPlanRoute(body.stops, past).catch(() => "unavailable" as const) : undefined;
  if (canonicalStops === "unavailable") return publicApiError("We couldn't check the pubs. Try again.", "UNAVAILABLE", 503, { retryable: true });
  if (hasStops && (!canonicalStops || !isPlanStopCount(canonicalStops.length) || expectedRouteRevision === undefined || status)) return publicApiError((canonicalStops ? null : closedStopLine(body.stops, past)) ?? `Choose ${PLAN_STOP_COUNT_RANGE_SENTENCE} different listed stops and use the latest route version.`, "PLAN_ROUTE_INVALID", 400);
  let stops = canonicalStops;
  const startChanged = Boolean(editDetails && current && Date.parse(current.plan.startTime) !== Date.parse(editDetails.startTime));
  let firstStopChanged = false;
  let savedAnchor: string | null = null;
  if (canonicalStops) {
    if (!current) return publicApiError("That plan doesn't exist.", "PLAN_NOT_FOUND", 404);
    firstStopChanged = startStopChanged(current.stops, canonicalStops);
    savedAnchor = current.plan.anchorVenueId ?? null;
    stops = (await resolvePlanSelectedDrinkPriceEvidence(canonicalStops, body.stops as unknown[], nightContext ?? current.context))
      .map((stop, position) => ({ ...stop, position }));
  }
  // Anchored upgrade (§3.3): a one-Stop draft rises to a grounded three-to-six-Stop
  // route only with a valid V2 proof over the exact new order.
  const upgrade = checkAnchoredUpgrade(stops, body.groundingProof, body.operationKey);
  if ("done" in upgrade) return upgrade.done;
  // A route write replaces night_context. Only an explicit details edit can change its note.
  const note = editDetails?.note === undefined ? current?.plan.note : editDetails.note;
  const savedContext = nightContext && note !== undefined ? { ...nightContext, note } : nightContext;
  if (editDetails && current && savedContext?.eventSchedule &&
    !await canVisitLaterPub(savedContext.eventSchedule, editDetails.startTime, stops ?? current.stops)) {
    return publicApiError("The later pub is closed at that time. Remove it or choose another finish.", "PLAN_ROUTE_INVALID", 400);
  }
  const result = await planStore().update(id, seat.token, {
    ...(status ? { status } : {}),
    ...(savedContext ? { context: savedContext } : {}),
    ...(editDetails ? { editDetails: { ...editDetails, note } } : {}),
    ...(stops ? { stops, expectedRouteRevision, groundedUpgrade: upgrade.groundedUpgrade || Boolean(savedAnchor && stops[0]?.venueId === savedAnchor) } : {}),
  });
  if (!result.ok) return planUpdateError(result.error);
  if (firstStopChanged || startChanged) deferPlanEditNotice(id);
  // The first grounded route transition emits plan_accepted once - the
  // token key is planId-scoped, so replays and later route edits never re-count.
  if (upgrade.groundedUpgrade && result.plan.plan.outcome === "route" && result.plan.plan.routeReadyAt) {
    return acceptedUpgradeResponse(id, result.plan, upgrade.upgradeAnchored);
  }
  return jsonNoStore(await withListedStopPints(result.plan));
}
