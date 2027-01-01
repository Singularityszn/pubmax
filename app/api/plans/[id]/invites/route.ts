import { requireJsonObject } from "@/lib/boundedRequest.server";
import { jsonNoStore } from "@/lib/apiResponses";
import { clientIp, hashIp } from "@/lib/supabase";
import { isLimited } from "@/lib/pintDrops";
import { publicApiError } from "@/lib/apiError";
import { isPlanId } from "@/lib/plan";
import { collaborationErrorResponse, collaborationIdempotencyKey } from "@/lib/planCollaborationHttp";
import { planCollaborationStore } from "@/lib/planCollaborationStore";
import { planSeatToken } from "@/lib/planSeatAccount.server";

export async function POST(request: Request, context: RouteContext<"/api/plans/[id]/invites">): Promise<Response> {
  const limiterKey = `plan-invites:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey, 30)) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
  }

  const { id } = await context.params;
  if (!isPlanId(id)) return publicApiError("That plan doesn't exist.", "PLAN_NOT_FOUND", 404);
  let body: Record<string, unknown>;
  try { body = requireJsonObject(await request.json()); } catch { return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400); }
  const seat = await planSeatToken(request, id, body.memberToken);
  if ("response" in seat) return seat.response;
  const result = await planCollaborationStore().createInvite(id, seat.token, {
    expiresInMinutes: typeof body.expiresInMinutes === "number" ? body.expiresInMinutes : 1_440,
    idempotencyKey: collaborationIdempotencyKey(request, body),
  });
  if (!result.ok) return collaborationErrorResponse(result.error);
  return jsonNoStore(result, { status: 201 });
}
