import { jsonNoStore } from "@/lib/apiResponses";
import { clientIp, hashIp } from "@/lib/supabase";
import { isLimited } from "@/lib/pintDrops";
import { publicApiError } from "@/lib/apiError";
import { cleanEndingSelection, isPlanId, type CrawlEnding, type PlanCompletionDTO, type PlanState } from "@/lib/plan";
import { planCompletionResult, planStateResult, planStore } from "@/lib/planStore";
import { CREW_NIGHT_MIN_PARTICIPANTS } from "@/lib/crew";
import { canonicalEndingSelection } from "@/lib/planEndingSelection.server";
import { planSigningPreflightResponse, planSigningUnavailableResponse } from "@/lib/planSigningHttp.server";
import { planMemberCapability } from "@/lib/planMemberCapability";
import { planSeatToken } from "@/lib/planSeatAccount.server";
import { resolvePlanProjection } from "@/lib/planPrivacyBoundary.server";
import { cleanText } from "@/lib/textClean";
import { completionLoopEventTokens } from "@/lib/verifiedAnalytics.server";

type Context = { params: Promise<{ id: string }> };
const ENDINGS: CrawlEnding[] = ["food", "get_home", "keep_going"];

// Whether the night that just ended had a crew, read off the roster the store
// already answered with. It reads the SAME threshold `crew_committed` is
// minted on (lib/crew.ts), so the two halves of the crew-night ratio cannot
// come to mean different things, and it travels as `eventProps` beside the
// tokens because the browser has to send the props the receipt was signed
// over. Never a roster count and never a plan id: docs/analytics/METRICS.md
// §2.2 and ADR 0009.
function completionEventProps(plan: PlanState): { crewNight: boolean } {
  return { crewNight: plan.crew.length >= CREW_NIGHT_MIN_PARTICIPANTS };
}

function completionResponse(
  plan: PlanState,
  completion: PlanCompletionDTO,
  created: boolean,
): Record<string, unknown> {
  const eventProps = completionEventProps(plan);
  return {
    plan,
    completion,
    created,
    eventProps,
    eventTokens: completionLoopEventTokens({
      completionId: completion.id,
      completedAt: completion.completedAt,
      ending: completion.ending,
      crewNight: eventProps.crewNight,
    }),
  };
}

function verifiedCompletionResponse(
  plan: PlanState,
  completion: PlanCompletionDTO,
  created: boolean,
  status = 200,
): Response {
  try {
    return jsonNoStore(completionResponse(plan, completion, created), { status });
  } catch (error) {
    const unavailable = planSigningUnavailableResponse(error);
    if (unavailable) return unavailable;
    throw error;
  }
}

// §4.10: the completion carries the route snapshot, where the night ended and
// when the crew arrived, so only a host/guest capability reads it. The plan id
// travels in share links, OG cards and push URLs, so anyone else gets the same
// preview answer the Plan, getin and recap routes give: whether it ended.
export async function GET(request: Request, context: Context): Promise<Response> {
  const { id } = await context.params;
  if (!isPlanId(id)) return publicApiError("That Plan doesn't exist.", "PLAN_NOT_FOUND", 404);
  const [planLookup, completionLookup] = await Promise.all([planStateResult(id), planCompletionResult(id)]);
  if (!planLookup.ok || !completionLookup.ok) return publicApiError("Plan completion data is temporarily unavailable.", "PLAN_COMPLETION_UNAVAILABLE", 503, { retryable: true });
  if (!planLookup.plan) return publicApiError("That Plan doesn't exist.", "PLAN_NOT_FOUND", 404);
  const projection = await resolvePlanProjection({ request, planId: id, state: planLookup.plan });
  if ("response" in projection) return projection.response;
  if (projection.visibility !== "member") {
    return jsonNoStore({ visibility: "preview", completed: completionLookup.completion !== null });
  }
  return jsonNoStore({ completion: completionLookup.completion });
}

function completionErrorResponse(error: string): Response {
  if (error === "closed") return publicApiError("This Plan has ended.", "PLAN_CLOSED", 409, { retryable: false });
  return publicApiError(
    error === "forbidden" ? "Only the Plan host can complete this Plan." : error === "conflict" ? "That route has changed. Refresh and try again." : error === "arrival_required" ? "Mark at least one route stop as arrived before completing this Plan." : error === "error" ? "Plan completion is temporarily unavailable." : "Could not complete this Plan.",
    error === "error" ? "PLAN_COMPLETION_UNAVAILABLE" : error === "forbidden" ? "PLAN_COMPLETION_FORBIDDEN" : error === "not_found" ? "PLAN_NOT_FOUND" : error === "conflict" ? "PLAN_ROUTE_CONFLICT" : error === "arrival_required" ? "PLAN_ARRIVAL_REQUIRED" : "PLAN_COMPLETION_INVALID",
    error === "forbidden" ? 403 : error === "not_found" ? 404 : error === "conflict" ? 409 : error === "error" ? 503 : 400,
    { retryable: error === "error" || error === "conflict" },
  );
}

export async function POST(request: Request, context: Context): Promise<Response> {
  const limiterKey = `plan-complete:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey, 30)) {
    return publicApiError("Too many requests, slow down.", "RATE_LIMITED", 429, { retryable: true });
  }

  const { id } = await context.params;
  if (!isPlanId(id)) return publicApiError("That Plan doesn't exist.", "PLAN_NOT_FOUND", 404);
  let body: unknown;
  try { body = await request.json(); } catch { return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400); }
  if (body === null || typeof body !== "object" || Array.isArray(body)) return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  const fields = body as Record<string, unknown>;
  const ending = typeof fields.ending === "string" && ENDINGS.includes(fields.ending as CrawlEnding) ? fields.ending as CrawlEnding : null;
  const rawToken = planMemberCapability(request, fields.memberToken);
  const terminalVenueId = cleanText(fields.terminalVenueId, 80);
  const endingSelection = ending ? cleanEndingSelection(fields.endingSelection, ending) : null;
  if (fields.finalPintDropId !== undefined) return publicApiError("We can't attach a final Pint Drop until we can confirm you're on this Plan.", "FINAL_PINT_DROP_FORBIDDEN", 400);
  const expectedRouteRevision = typeof fields.expectedRouteRevision === "number" && Number.isInteger(fields.expectedRouteRevision) && fields.expectedRouteRevision > 0 ? fields.expectedRouteRevision : null;
  if (!ending || !rawToken || !expectedRouteRevision) return publicApiError("Choose an ending and use the latest Plan link.", "PLAN_COMPLETION_INVALID", 400);
  if (!endingSelection) return publicApiError("Choose an ending from this route.", "PLAN_ENDING_SELECTION_INVALID", 400);
  if (ending === "food" && !terminalVenueId) return publicApiError("Include the current route stop before completing this Plan with food.", "PLAN_FOOD_TERMINAL_REQUIRED", 400);
  const seat = await planSeatToken(request, id, undefined, { token: rawToken });
  if ("response" in seat) return seat.response;
  const memberToken = seat.token;
  const signingUnavailable = planSigningPreflightResponse();
  if (signingUnavailable) return signingUnavailable;
  const [planLookup, completionLookup] = await Promise.all([
    planStateResult(id),
    planCompletionResult(id),
  ]);
  if (!planLookup.ok || !completionLookup.ok) return publicApiError("Plan completion data is temporarily unavailable.", "PLAN_COMPLETION_UNAVAILABLE", 503, { retryable: true });
  if (!planLookup.plan) return publicApiError("That Plan doesn't exist.", "PLAN_NOT_FOUND", 404);
  if (completionLookup.completion) {
    if (seat.identity?.role !== "host") return publicApiError("Only the Plan host can complete this Plan.", "PLAN_COMPLETION_FORBIDDEN", 403);
    return verifiedCompletionResponse(planLookup.plan, completionLookup.completion, false);
  }
  const canonicalSelection = await canonicalEndingSelection(planLookup.plan, endingSelection, terminalVenueId);
  if (!canonicalSelection) {
    return publicApiError("That ending is no longer available. Choose another.", "PLAN_ENDING_EVIDENCE_STALE", 409);
  }
  const result = await planStore().complete(id, memberToken, {
    expectedRouteRevision,
    ending,
    ...(terminalVenueId ? { terminalVenueId } : {}),
    endingSelection: canonicalSelection,
  });
  if (!result.ok) return completionErrorResponse(result.error);
  return verifiedCompletionResponse(result.plan, result.completion, result.created, result.created ? 201 : 200);
}
