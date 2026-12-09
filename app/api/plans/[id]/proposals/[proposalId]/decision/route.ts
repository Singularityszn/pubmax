import { requireJsonObject } from "@/lib/boundedRequest.server";
import { jsonNoStore } from "@/lib/apiResponses";
import { clientIp, hashIp } from "@/lib/supabase";
import { isLimited } from "@/lib/pintDrops";
import { publicApiError } from "@/lib/apiError";
import { isPlanId } from "@/lib/plan";
import { collaborationErrorResponse, collaborationIdempotencyKey } from "@/lib/planCollaborationHttp";
import { planCollaborationStore } from "@/lib/planCollaborationStore";
import { planSeatToken } from "@/lib/planSeatAccount.server";
import { fireAndForgetPush, notifyPlanUpdate } from "@/lib/pushSender";
import { pushTokenStore } from "@/lib/pushTokenStore";
import { planStateResult, planStore } from "@/lib/planStore";
import { startStopChanged } from "@/lib/planRoute";
import { deferPlanEditNotice } from "@/lib/planCrewAlerts.server";

type Context = { params: Promise<{ id: string; proposalId: string }> };

export async function POST(request: Request, context: Context): Promise<Response> {
  const limiterKey = `plan-proposal-decision:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey, 30)) {
    return publicApiError("Too many requests, slow down.", "RATE_LIMITED", 429, { retryable: true });
  }

  const { id, proposalId } = await context.params;
  if (!isPlanId(id)) return publicApiError("That Plan doesn't exist.", "PLAN_NOT_FOUND", 404);
  let body: Record<string, unknown>;
  try { body = requireJsonObject(await request.json()); } catch { return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400); }
  const decision = body.decision === "accepted" ? "accepted" : body.decision === "rejected" ? "rejected" : null;
  if (!decision) return publicApiError("Choose accepted or rejected.", "PLAN_COLLAB_INVALID", 400);
  const seat = await planSeatToken(request, id, body.memberToken);
  if ("response" in seat) return seat.response;
  const memberToken = seat.token;
  const before = decision === "accepted" ? await planStateResult(id) : null;
  if (before && !before.ok) return collaborationErrorResponse("error");
  if (before?.ok && !before.plan) return collaborationErrorResponse("not_found");
  const result = await planCollaborationStore().decideProposal(id, memberToken, proposalId, decision, collaborationIdempotencyKey(request, body), async (proposal) => {
    const applied = await planStore().update(id, memberToken, { stops: proposal.stops, expectedRouteRevision: proposal.expectedRouteRevision, groundedUpgrade: proposal.grounded === true });
    return applied.ok;
  });
  if (!result.ok) return collaborationErrorResponse(result.error);
  if (decision === "accepted" && before?.ok && before.plan && startStopChanged(before.plan.stops, result.proposal.stops)) deferPlanEditNotice(id);
  fireAndForgetPush(async () => {
    if (!await pushTokenStore().claimPlanUpdate(`proposal:${id}:${proposalId}`)) return;
    await notifyPlanUpdate({ planId: id, reason: decision === "accepted" ? "proposal_accepted" : "proposal_rejected", title: "Plan updated", body: "A route proposal has a decision." });
  });
  return jsonNoStore(result);
}
