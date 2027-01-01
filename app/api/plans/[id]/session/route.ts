import { jsonNoStore } from "@/lib/apiResponses";
import { clientIp, hashIp } from "@/lib/supabase";
import { isLimited } from "@/lib/pintDrops";
import { publicApiError } from "@/lib/apiError";
import { verifyCallerAuth } from "@/lib/authServer";
import { authReadSetCookie } from "@/lib/authReadCredential.server";
import { isPlanId } from "@/lib/plan";
import { crawlPlanSeatId } from "@/lib/openCrawlInvite.server";
import {
  claimPlanMembership,
  planAccountRecoveryToken,
  recoverPlanMembership,
} from "@/lib/planCrewIdentity";
import {
  attachPlanMemberSession,
  planMemberCookieCapability,
} from "@/lib/planMemberCapability";
import { GUEST_PLAN_ASK_STATUS } from "@/lib/guestPlan";
import { planClaimAsked, planSeatToken } from "@/lib/planSeatAccount.server";
import { planMemberIdentityResult } from "@/lib/planStore";
import { PLAN_IDEMPOTENCY_ERROR, planMutationIdempotencyKey } from "@/lib/planMutationHttp";

type Context = { params: Promise<{ id: string }> };

const PLAN_ACCOUNT_RECOVERY_PER_PLAN_LIMIT = 20;
const PLAN_ACCOUNT_RECOVERY_PER_IP_LIMIT = 200;

export async function GET(request: Request, context: Context): Promise<Response> {
  const { id } = await context.params;
  if (!isPlanId(id)) return publicApiError("That plan doesn't exist.", "PLAN_NOT_FOUND", 404, { details: { active: false } });
  const seat = await planSeatToken(request, id, undefined, { read: true, accountless: "session-read" });
  if ("response" in seat) return seat.response;
  if (!seat.identity) return jsonNoStore({ active: false }, { status: 200 });
  return jsonNoStore({
    active: true,
    role: seat.identity.role,
    collaborationAuthorized: seat.identity.collaborationAuthorized,
  });
}

export async function POST(request: Request, context: Context): Promise<Response> {
  const limiterKey = `plan-session:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey, 30)) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
  }

  const { id } = await context.params;
  if (!isPlanId(id)) return publicApiError("That plan doesn't exist.", "PLAN_NOT_FOUND", 404, { details: { active: false } });
  const seat = await planSeatToken(request, id, undefined, { read: "exchange", accountless: "session-exchange" });
  if ("response" in seat) return seat.response;
  if (!seat.token) return publicApiError("This plan link doesn't work.", "PLAN_SESSION_REQUIRED", 401, { details: { active: false } });
  if (!seat.identity) return publicApiError("That Plan link is no longer active.", "PLAN_SESSION_FORBIDDEN", 401, { details: { active: false } });
  return attachPlanMemberSession(jsonNoStore({
    active: true,
    role: seat.identity.role,
    collaborationAuthorized: seat.identity.collaborationAuthorized,
  }), request, id, seat.token);
}

/** Restore a lost Plan capability from the signed-in account's stamped seat. */
export async function PATCH(request: Request, context: Context): Promise<Response> {
  const { id } = await context.params;
  if (!isPlanId(id)) {
    return publicApiError("That plan doesn't exist.", "PLAN_NOT_FOUND", 404);
  }
  const idempotencyKey = planMutationIdempotencyKey(request, {});
  if (!idempotencyKey) {
    return publicApiError(
      PLAN_IDEMPOTENCY_ERROR.error,
      PLAN_IDEMPOTENCY_ERROR.code,
      400,
    );
  }
  const auth = await verifyCallerAuth(request);
  if (auth.status === "unavailable") {
    return publicApiError(
      "We couldn't check your account. Try again.",
      "PLAN_ACCOUNT_RECOVERY_UNAVAILABLE",
      503,
      { retryable: true },
    );
  }
  if (auth.status !== "verified") {
    return publicApiError(
      "Sign in to restore this Plan.",
      "UNAUTHENTICATED",
      401,
    );
  }
  const requestIp = clientIp(request);
  const globalLimiterKey = `plan-account-recovery:ip:${hashIp(requestIp)}`;
  const planLimiterKey = `plan-account-recovery:plan:${hashIp(`${requestIp}:${auth.identity.id}:${id}`)}`;
  if (
    await isLimited(
      globalLimiterKey,
      globalLimiterKey,
      PLAN_ACCOUNT_RECOVERY_PER_IP_LIMIT,
    ) ||
    await isLimited(
      planLimiterKey,
      planLimiterKey,
      PLAN_ACCOUNT_RECOVERY_PER_PLAN_LIMIT,
    )
  ) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
  }
  const memberToken = planAccountRecoveryToken(id, auth.identity.id);
  const recovered = await recoverPlanMembership(
    id,
    auth.identity.id,
    memberToken,
  );
  if (!recovered.ok) {
    if (recovered.error === "error") {
      return publicApiError(
        "Plans aren't working right now. Try again.",
        "PLAN_ACCOUNT_RECOVERY_UNAVAILABLE",
        503,
        { retryable: true },
      );
    }
    if (recovered.error === "conflict") {
      return publicApiError(
        "We couldn't get you back into this plan.",
        "PLAN_ACCOUNT_RECOVERY_CONFLICT",
        409,
      );
    }
    return publicApiError(
      "No Plan membership was found for this account.",
      "PLAN_ACCOUNT_MEMBERSHIP_NOT_FOUND",
      404,
    );
  }
  // The seat is claimed, so its reads need the account too. GoTrue has just
  // verified this bearer, and an expired read credential must not undo the recovery.
  const response = jsonNoStore({
    active: true,
    role: recovered.identity.role,
    collaborationAuthorized: recovered.identity.collaborationAuthorized,
  });
  response.headers.append("Set-Cookie", authReadSetCookie(auth.identity.id));
  return attachPlanMemberSession(response, request, id, memberToken);
}

/** Bind a guest-created Plan to the account that now owns its member session. */
export async function PUT(request: Request, context: Context): Promise<Response> {
  const limiterKey = `plan-account-claim:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey, 20)) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
  }

  const { id } = await context.params;
  if (!isPlanId(id)) {
    return publicApiError("That plan doesn't exist.", "PLAN_NOT_FOUND", 404);
  }
  const auth = await verifyCallerAuth(request);
  if (auth.status === "unavailable") {
    return publicApiError(
      "We couldn't check your account. Try again.",
      "PLAN_ACCOUNT_CLAIM_UNAVAILABLE",
      503,
      { retryable: true },
    );
  }
  if (auth.status !== "verified") {
    return publicApiError(
      "Sign in to save this Plan to your account.",
      "UNAUTHENTICATED",
      401,
    );
  }
  const token = planMemberCookieCapability(request, id);
  if (!token) {
    return publicApiError(
      "Open this Plan in the browser that created or joined it.",
      "PLAN_ACCOUNT_CLAIM_FORBIDDEN",
      403,
    );
  }
  const member = await planMemberIdentityResult(id, token);
  if (!member.ok) {
    return publicApiError(
      "Plans aren't working right now. Try again.",
      "PLAN_ACCOUNT_CLAIM_UNAVAILABLE",
      503,
      { retryable: true },
    );
  }
  const seat = member.identity
    ? { ok: true as const, memberId: member.identity.memberId }
    : await crawlPlanSeatId(id, token);
  if (!seat.ok) {
    return publicApiError(
      "Plans aren't working right now. Try again.",
      "PLAN_ACCOUNT_CLAIM_UNAVAILABLE",
      503,
      { retryable: true },
    );
  }
  if (!seat.memberId) {
    return publicApiError(
      "That Plan session is no longer active.",
      "PLAN_ACCOUNT_CLAIM_FORBIDDEN",
      403,
    );
  }
  const asked = await planClaimAsked(request, id, token);
  if (asked === "too-large") return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
  if (asked === false) {
    return publicApiError("Ask to keep this Plan first.", "PLAN_ACCOUNT_CLAIM_ASK", GUEST_PLAN_ASK_STATUS);
  }
  const outcome = asked === null ? "error" : await claimPlanMembership(
    id,
    seat.memberId,
    auth.identity.id,
  );
  if (outcome === "error") {
    return publicApiError(
      "Plans aren't working right now. Try again.",
      "PLAN_ACCOUNT_CLAIM_UNAVAILABLE",
      503,
      { retryable: true },
    );
  }
  if (outcome === "not_found") {
    return publicApiError("That plan doesn't exist.", "PLAN_NOT_FOUND", 404);
  }
  if (outcome === "conflict") {
    return publicApiError(
      "This Plan membership belongs to a different account.",
      "PLAN_ACCOUNT_CLAIM_CONFLICT",
      409,
    );
  }
  return jsonNoStore({
    claimed: outcome === "claimed",
    role: member.identity?.role ?? "guest",
  });
}
