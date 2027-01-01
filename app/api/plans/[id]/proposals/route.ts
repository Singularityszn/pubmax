import { requireJsonObject } from "@/lib/boundedRequest.server";
import { jsonNoStore } from "@/lib/apiResponses";
import { clientIp, hashIp } from "@/lib/supabase";
import { isLimited } from "@/lib/pintDrops";
import { publicApiError } from "@/lib/apiError";
import { isPlanId } from "@/lib/plan";
import { canonicalPlanRoute, closedStopLine, pastClosedStops } from "@/lib/planRoute";
import { collaborationErrorResponse, collaborationIdempotencyKey } from "@/lib/planCollaborationHttp";
import { planCollaborationStore } from "@/lib/planCollaborationStore";
import { planStateResult } from "@/lib/planStore";
import { planSeatToken } from "@/lib/planSeatAccount.server";
import { cleanSelectedDrinkPriceEvidence } from "@/lib/planSelectedDrinkPriceEvidence";

export async function POST(request: Request, context: RouteContext<"/api/plans/[id]/proposals">): Promise<Response> {
  const limiterKey = `plan-proposals:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey, 30)) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
  }

  const { id } = await context.params;
  if (!isPlanId(id)) return publicApiError("That plan doesn't exist.", "PLAN_NOT_FOUND", 404);
  let body: Record<string, unknown>;
  try { body = requireJsonObject(await request.json()); } catch { return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400); }
  const seat = await planSeatToken(request, id, body.memberToken);
  if ("response" in seat) return seat.response;
  let past: ReturnType<typeof pastClosedStops> = [];
  if (seat.identity && closedStopLine(body.stops)) {
    const saved = await planStateResult(id);
    if (!saved.ok) return publicApiError("Plans aren't working right now. Try again.", "PLAN_STORE_UNAVAILABLE", 503, { retryable: true });
    if (saved.plan) past = pastClosedStops(saved.plan);
  }
  const stops = await canonicalPlanRoute(body.stops, past).catch(() => "unavailable" as const);
  if (stops === "unavailable") return publicApiError("We couldn't check the pubs. Try again.", "UNAVAILABLE", 503, { retryable: true });
  const closedLine = stops ? null : closedStopLine(body.stops, past);
  if (closedLine) return publicApiError(closedLine, "PLAN_ROUTE_INVALID", 400);
  const submitted = Array.isArray(body.stops) ? body.stops : [];
  const hintedStops = stops?.map((stop, position) => {
    const raw = submitted[position];
    const hint = cleanSelectedDrinkPriceEvidence(raw && typeof raw === "object" ? (raw as Record<string, unknown>).selectedDrinkPriceEvidence : null);
    return { ...stop, ...(hint ? { selectedDrinkPriceEvidence: hint } : {}) };
  });
  const result = await planCollaborationStore().createProposal(id, seat.token, {
    reason: typeof body.reason === "string" ? body.reason : "",
    expectedRouteRevision: typeof body.expectedRouteRevision === "number" ? body.expectedRouteRevision : 0,
    stops: hintedStops ?? [],
    groundingProof: body.groundingProof,
    operationKey: body.operationKey,
    resolvedConstraintIds: Array.isArray(body.resolvedConstraintIds) ? body.resolvedConstraintIds.filter((value): value is string => typeof value === "string") : [],
    idempotencyKey: collaborationIdempotencyKey(request, body),
  });
  if (!result.ok) return collaborationErrorResponse(result.error);
  return jsonNoStore(result, { status: 201 });
}
