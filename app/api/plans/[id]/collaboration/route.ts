import { jsonNoStore } from "@/lib/apiResponses";
import { publicApiError } from "@/lib/apiError";
import { isPlanId } from "@/lib/plan";
import { collaborationErrorResponse } from "@/lib/planCollaborationHttp";
import { planCollaborationStore } from "@/lib/planCollaborationStore";
import { planSeatToken } from "@/lib/planSeatAccount.server";
import { withPlanRequestReads } from "@/lib/planRequestReads.server";

export const GET = withPlanRequestReads(async (request: Request, context: RouteContext<"/api/plans/[id]/collaboration">): Promise<Response> => {
  const { id } = await context.params;
  if (!isPlanId(id)) return publicApiError("That plan doesn't exist.", "PLAN_NOT_FOUND", 404);
  const seat = await planSeatToken(request, id, undefined, { read: true });
  if ("response" in seat) return seat.response;
  const result = await planCollaborationStore().list(id, seat.token);
  if (!result.ok) return collaborationErrorResponse(result.error);
  return jsonNoStore(result);
});
