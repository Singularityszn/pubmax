// Member-bound RSVP updates and host moderation for a public invite guest list.
// Lives under /api/plans/[id]/… so the path-scoped HttpOnly member cookie
// (Path=/api/plans/${planId}) is sent and planMemberCapability can restore
// host authority after a hard navigation to /invite/[token]. The public
// write path stays on /api/invite/[token]/rsvp. Both writes need a signed-in
// account with a handle, and removal needs the host's account. Its bearer is in
// Authorization here, so the member capability comes from the cookie or the
// body only, and a seat another account claimed grants nothing.

import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson, RequestBodyTooLargeError, requireJsonObject } from "@/lib/boundedRequest.server";
import { clientIp, hashActor, hashIp } from "@/lib/supabase";
import { isLimited } from "@/lib/pintDrops";
import { authUnavailableError, publicApiError } from "@/lib/apiError";
import { verifyCallerAuth } from "@/lib/authServer";
import { socialFreezeResponse } from "@/lib/opsFreeze";
import { planSeatServesAccount } from "@/lib/planCrewIdentity";
import { isPlanId } from "@/lib/plan";
import { retireGuestReply } from "@/lib/planGuestReply.server";
import { isRsvpStatus } from "@/lib/planInvite";
import { inviteRsvpAccount } from "@/lib/planInviteRsvpAccount.server";
import { resolveClassicInvitePlan } from "@/lib/planInviteResolve";
import { attachPlanMemberSession, planMemberCapabilityBesideAccount } from "@/lib/planMemberCapability";
import { planMemberIdentityResult, planStateResult } from "@/lib/planStore";
import {
  PlanCrewFullError,
  PlanHostCannotRsvpError,
  PlanInviteMembershipMismatchError,
  RsvpCapExceededError,
  PlanTimeChangedError,
  PlanTimeVoteOpenError,
  UnknownPlanError,
  rsvpStore,
} from "@/lib/planInviteRsvpStore";
import { deferPlanRsvpNotice } from "@/lib/hostRsvpNotice.server";
import { readString } from "@/lib/textClean";

type Context = { params: Promise<{ id: string }> };

const RSVP_LIMIT = 8;
const RSVP_WINDOW_MS = 60_000;

export async function POST(request: Request, context: Context): Promise<Response> {
  const frozen = socialFreezeResponse();
  if (frozen) return frozen;

  const limiterKey = `plan-invite-rsvp:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey, 30)) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
  }

  const { id: planId } = await context.params;
  if (!isPlanId(planId)) {
    return publicApiError("That plan doesn't exist.", "PLAN_NOT_FOUND", 404);
  }

  let body: Record<string, unknown>;
  try {
    body = requireJsonObject(await boundedJson(request));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }

  const inviteToken = readString(body.inviteToken);
  const status = body.status;
  if (!inviteToken || !isRsvpStatus(status)) {
    return publicApiError("We couldn't save that reply. Try again.", "INVALID_REQUEST", 400);
  }

  const caller = await inviteRsvpAccount(request);
  if ("response" in caller) return caller.response;
  const { submitterHash, displayName } = caller.account;

  const resolved = await resolveClassicInvitePlan(inviteToken, status === "declined" ? undefined : body.startTime);
  if ("response" in resolved) return resolved.response;
  if (resolved.planId !== planId) {
    return publicApiError("This invite link doesn't work.", "NOT_FOUND", 404);
  }
  if (resolved.over) return publicApiError("This night is over, so replies are closed.", "PLAN_CLOSED", 409, { retryable: false });

  const memberToken = planMemberCapabilityBesideAccount(request, body.memberToken);
  const identityResult = await planMemberIdentityResult(planId, memberToken);
  if (!identityResult.ok) {
    return publicApiError("Replies aren't working right now. Try again.", "UNAVAILABLE", 503, { retryable: true });
  }
  const identity = identityResult.identity;
  const serves = identity ? await planSeatServesAccount(planId, identity.memberId, caller.account.userId) : false;
  if (serves === null) {
    return publicApiError("Replies aren't working right now. Try again.", "UNAVAILABLE", 503, { retryable: true });
  }
  if (!identity || !serves) {
    return publicApiError("Join this plan again.", "PLAN_MEMBER_SESSION_REVOKED", 403);
  }
  if (identity.role === "host") {
    return publicApiError("You're already in this plan.", "PLAN_HOST_CANNOT_RSVP", 409);
  }

  const tokenHash = hashActor(inviteToken);
  if (
    (await isLimited(`invite-rsvp:${submitterHash}`, `invite-rsvp:${submitterHash}`, RSVP_LIMIT, RSVP_WINDOW_MS))
    || (await isLimited(`invite-rsvp-token:${tokenHash}`, `invite-rsvp-token:${tokenHash}`, RSVP_LIMIT * 4, RSVP_WINDOW_MS))
  ) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
  }

  try {
    const { summary: savedSummary, isUpdate, statusChanged, membership } = await rsvpStore().upsert(
      planId,
      submitterHash,
      displayName,
      status,
      { memberToken: memberToken!, identity },
      caller.account.userId,
      resolved.startTime,
    );
    const replaced = await retireGuestReply(request, planId);
    const summary = replaced ? await rsvpStore().summarize(planId) : savedSummary;
    if (statusChanged && replaced !== status) deferPlanRsvpNotice(planId, status);
    const response = jsonNoStore({ summary, isUpdate: isUpdate || replaced !== null, ...(membership ?? {}) }, { status: 200 });
    return membership
      ? attachPlanMemberSession(response, request, planId, membership.memberToken)
      : response;
  } catch (error) {
    if (error instanceof PlanInviteMembershipMismatchError) {
      return publicApiError("That RSVP belongs to another Plan member.", "PLAN_INVITE_RSVP_FORBIDDEN", 403);
    }
    if (error instanceof PlanTimeChangedError) {
      return publicApiError("Check the new meeting time before you reply.", "PLAN_TIME_CHANGED", 409);
    }
    if (error instanceof PlanTimeVoteOpenError) {
      return publicApiError("The group is voting on a time. Check the invitation.", "PLAN_TIME_VOTE_OPEN", 409);
    }
    if (error instanceof UnknownPlanError) {
      return publicApiError("This invite link doesn't work.", "NOT_FOUND", 404);
    }
    if (error instanceof RsvpCapExceededError) {
      return publicApiError("This guest list is full.", "CONFLICT", 409);
    }
    if (error instanceof PlanCrewFullError) {
      return publicApiError("This plan is full.", "PLAN_CREW_FULL", 409);
    }
    if (error instanceof PlanHostCannotRsvpError) {
      return publicApiError("You're already in this plan.", "PLAN_HOST_CANNOT_RSVP", 409);
    }
    console.error("[plan-invite-rsvp] POST failed:", error instanceof Error ? error.stack || error.message : error);
    return publicApiError("Replies aren't working right now. Try again.", "UNAVAILABLE", 503, { retryable: true });
  }
}

export async function DELETE(request: Request, context: Context): Promise<Response> {
  const limiterKey = `plan-invite-rsvp:${hashIp(clientIp(request))}`;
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
    return publicApiError("We couldn't remove that reply. Try again.", "PLAN_INVITE_RSVP_UNAVAILABLE", 503, { retryable: true });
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

  const rsvpId = readString(body.rsvpId);
  if (!rsvpId) return publicApiError("Missing RSVP id.", "PLAN_INVITE_RSVP_MISSING_ID", 400);

  const auth = await verifyCallerAuth(request);
  if (auth.status === "unavailable") return authUnavailableError();
  if (auth.status !== "verified") return publicApiError("Sign in to remove an RSVP.", "UNAUTHENTICATED", 401);
  const memberToken = planMemberCapabilityBesideAccount(request, body.memberToken);
  const member = await planMemberIdentityResult(planId, memberToken);
  if (!member.ok) {
    return publicApiError("We couldn't remove that reply. Try again.", "PLAN_INVITE_RSVP_UNAVAILABLE", 503, { retryable: true });
  }
  const identity = member.identity;
  const serves = identity?.role === "host" ? await planSeatServesAccount(planId, identity.memberId, auth.identity.id) : false;
  if (serves === null) {
    return publicApiError("We couldn't remove that reply. Try again.", "PLAN_INVITE_RSVP_UNAVAILABLE", 503, { retryable: true });
  }
  if (!serves) {
    return publicApiError("Only the host can remove an RSVP.", "PLAN_INVITE_RSVP_FORBIDDEN", 403);
  }

  try {
    await rsvpStore().remove(planId, rsvpId);
    return jsonNoStore({ ok: true }, { status: 200 });
  } catch (err) {
    console.error("[plan-invite-rsvp] DELETE failed:", err instanceof Error ? err.stack || err.message : err);
    return publicApiError("We couldn't remove that reply. Try again.", "PLAN_INVITE_RSVP_UNAVAILABLE", 503, { retryable: true });
  }
}
