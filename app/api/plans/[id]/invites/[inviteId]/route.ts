import { requireJsonObject } from "@/lib/boundedRequest.server";
import { jsonNoStore } from "@/lib/apiResponses";
import { clientIp, hashIp } from "@/lib/supabase";
import { isLimited } from "@/lib/pintDrops";
import { publicApiError } from "@/lib/apiError";
import { isPlanId } from "@/lib/plan";
import { collaborationErrorResponse, collaborationIdempotencyKey } from "@/lib/planCollaborationHttp";
import { planCollaborationStore } from "@/lib/planCollaborationStore";
import { planSeatToken } from "@/lib/planSeatAccount.server";

type Context = { params: Promise<{ id: string; inviteId: string }> };

export async function DELETE(request: Request, context: Context): Promise<Response> {
  const limiterKey = `plan-invite-revoke:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey, 30)) {
    return publicApiError("Too many requests, slow down.", "RATE_LIMITED", 429, { retryable: true });
  }

  const { id, inviteId } = await context.params;
  if (!isPlanId(id)) return publicApiError("That Plan doesn't exist.", "PLAN_NOT_FOUND", 404);
  let body: Record<string, unknown> = {};
  try {
    const text = await request.text();
    if (text.trim()) body = requireJsonObject(JSON.parse(text));
  } catch {
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }
  const seat = await planSeatToken(request, id, body.memberToken);
  if ("response" in seat) return seat.response;
  const result = await planCollaborationStore().revokeInvite(id, seat.token, inviteId, collaborationIdempotencyKey(request, body));
  if (!result.ok) return collaborationErrorResponse(result.error);
  return jsonNoStore(result);
}
