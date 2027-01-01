// Host-only rotation of a plan's public invite token. Mints a fresh token,
// invalidating the old /invite/[token] link immediately. Lives under
// /api/plans/[id]/… so the path-scoped HttpOnly member cookie
// (Path=/api/plans/${planId}) is sent and planSeatToken can restore
// host authority. Mirrors invite-rsvp/route.ts's fencing order.

import { boundedJson, RequestBodyTooLargeError, requireJsonObject } from "@/lib/boundedRequest.server";
import { jsonNoStore } from "@/lib/apiResponses";
import { clientIp, hashIp } from "@/lib/supabase";
import { isLimited } from "@/lib/pintDrops";
import { publicApiError } from "@/lib/apiError";
import { socialFreezeResponse } from "@/lib/opsFreeze";
import { isPlanId } from "@/lib/plan";
import { planSeatToken } from "@/lib/planSeatAccount.server";
import { planStateResult, rotateInviteToken } from "@/lib/planStore";

export async function POST(request: Request, context: RouteContext<"/api/plans/[id]/invite-rotate">): Promise<Response> {
  const limiterKey = `plan-invite-rotate:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey, 30)) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
  }

  const frozen = socialFreezeResponse();
  if (frozen) return frozen;

  const { id: planId } = await context.params;
  if (!isPlanId(planId)) {
    return publicApiError("That plan doesn't exist.", "PLAN_NOT_FOUND", 404);
  }

  const state = await planStateResult(planId);
  if (!state.ok) {
    return publicApiError("We couldn't make a new link. Try again.", "PLAN_INVITE_ROTATE_UNAVAILABLE", 503, { retryable: true });
  }
  if (!state.plan) {
    return publicApiError("That plan doesn't exist.", "PLAN_NOT_FOUND", 404);
  }

  let body: Record<string, unknown>;
  try {
    body = requireJsonObject(await boundedJson(request));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }

  const seat = await planSeatToken(request, planId, body.memberToken, { accountless: "invite-rotate" });
  if ("response" in seat) return seat.response;
  if (seat.identity?.role !== "host") {
    return publicApiError("Only the host can make a new link.", "PLAN_INVITE_ROTATE_FORBIDDEN", 403);
  }

  try {
    const result = await rotateInviteToken(planId);
    if (!result.ok || !result.inviteToken) {
      return publicApiError("We couldn't make a new link. Try again.", "PLAN_INVITE_ROTATE_UNAVAILABLE", 503, { retryable: true });
    }
    return jsonNoStore({ ok: true, inviteToken: result.inviteToken }, { status: 200 });
  } catch (err) {
    console.error("[plan-invite-rotate] POST failed:", err instanceof Error ? err.stack || err.message : err);
    return publicApiError("We couldn't make a new link. Try again.", "PLAN_INVITE_ROTATE_UNAVAILABLE", 503, { retryable: true });
  }
}
