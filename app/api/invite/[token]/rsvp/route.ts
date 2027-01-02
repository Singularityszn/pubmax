// RSVP on a plan's public invite page. POST needs the invite link and either a
// signed-in account with a handle (lib/planInviteRsvpAccount.server.ts) or, when
// signed out, a first name (lib/planGuestReply.server.ts).
// Host removal of a guest row lives under /api/plans/[id]/invite-rsvp so the
// path-scoped HttpOnly member cookie can authorize after a hard invite open.

import { authUnavailableError, publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { verifyCallerAuth } from "@/lib/authServer";
import { boundedJson, RequestBodyTooLargeError, requireJsonObject } from "@/lib/boundedRequest.server";
import { socialFreezeResponse } from "@/lib/opsFreeze";
import { isLimited } from "@/lib/pintDrops";
import { cleanGuestName, guestReplier, retireGuestReply } from "@/lib/planGuestReply.server";
import { isRsvpStatus } from "@/lib/planInvite";
import { inviteRsvpAccount, type InviteRsvpAccount } from "@/lib/planInviteRsvpAccount.server";
import { resolveClassicInvitePlan } from "@/lib/planInviteResolve";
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
import { attachPlanMemberSession } from "@/lib/planMemberCapability";
import { planCrewCommittedReceipt, type PlanCrewCommittedReceipt } from "@/lib/planCrewCommitted.server";
import { planStateResult } from "@/lib/planStore";
import { clientIp, hashActor, hashIp } from "@/lib/supabase";
import { deferPlanRsvpNotice } from "@/lib/hostRsvpNotice.server";

const RSVP_LIMIT = 8;
const RSVP_WINDOW_MS = 60_000;

export async function GET(request: Request, { params }: { params: Promise<{ token: string }> }): Promise<Response> {
  const key = `invite-rsvp-read:${hashIp(clientIp(request))}`;
  if (await isLimited(key, key, 60, undefined, { read: true })) return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
  const { token } = await params;
  const resolved = await resolveClassicInvitePlan(token);
  if ("response" in resolved) return resolved.response;
  try {
    return jsonNoStore({ summary: await rsvpStore().summarize(resolved.planId) });
  } catch {
    return publicApiError("Replies aren't working right now. Try again.", "UNAVAILABLE", 503, { retryable: true });
  }
}

function rsvpFailure(err: unknown): Response {
  if (err instanceof PlanTimeChangedError) {
    return publicApiError("Check the new meeting time before you reply.", "PLAN_TIME_CHANGED", 409);
  }
  if (err instanceof PlanTimeVoteOpenError) {
    return publicApiError("The group is voting on a time. Check the invitation.", "PLAN_TIME_VOTE_OPEN", 409);
  }
  if (err instanceof UnknownPlanError) {
    return publicApiError("This invite link doesn't work.", "NOT_FOUND", 404);
  }
  if (err instanceof RsvpCapExceededError) {
    return publicApiError("This guest list is full.", "CONFLICT", 409);
  }
  if (err instanceof PlanCrewFullError) {
    return publicApiError("This plan is full.", "PLAN_CREW_FULL", 409);
  }
  if (err instanceof PlanInviteMembershipMismatchError) {
    return publicApiError("That RSVP belongs to another Plan member.", "PLAN_INVITE_RSVP_FORBIDDEN", 403);
  }
  if (err instanceof PlanHostCannotRsvpError) {
    return publicApiError("You're already in this plan.", "PLAN_HOST_CANNOT_RSVP", 409);
  }
  console.error("[invite-rsvp] POST failed:", err instanceof Error ? err.stack || err.message : err);
  return publicApiError("Replies aren't working right now. Try again.", "UNAVAILABLE", 503, { retryable: true });
}

type Replier = { account: InviteRsvpAccount } | { guestName: string } | { response: Response };

/** A signed-out caller who sends a name replies as a guest. Everyone else replies as their account. */
async function resolveReplier(request: Request, body: Record<string, unknown>): Promise<Replier> {
  if (!("name" in body)) return inviteRsvpAccount(request);
  const auth = await verifyCallerAuth(request);
  if (auth.status === "unavailable") return { response: authUnavailableError() };
  if (auth.status !== "absent") return inviteRsvpAccount(request);
  const guestName = cleanGuestName(body.name);
  return guestName ? { guestName } : { response: publicApiError("Add your first name.", "GUEST_NAME_REQUIRED", 400) };
}

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }): Promise<Response> {
  const frozen = socialFreezeResponse();
  if (frozen) return frozen;

  const limiterKey = `plan-invite-rsvp:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey, 30)) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
  }

  let body: Record<string, unknown>;
  try {
    body = requireJsonObject(await boundedJson(request));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }

  const status = body?.status;
  if (!isRsvpStatus(status)) return publicApiError("Choose Going, Maybe or Can't go.", "INVALID_REQUEST", 400);

  const replier = await resolveReplier(request, body);
  if ("response" in replier) return replier.response;

  const { token } = await params;
  const resolved = await resolveClassicInvitePlan(token, status === "declined" ? undefined : body.startTime);
  if ("response" in resolved) return resolved.response;
  if (resolved.over) return publicApiError("This night is over, so replies are closed.", "PLAN_CLOSED", 409, { retryable: false });

  const guest = "guestName" in replier ? guestReplier(request, resolved.planId) : null;
  const userId = "account" in replier ? replier.account.userId : undefined;
  const submitterHash = "account" in replier ? replier.account.submitterHash : guest!.submitterHash;
  const displayName = "account" in replier ? replier.account.displayName : replier.guestName;

  const tokenHash = hashActor(token);
  // Per-person and per-invite budgets.
  if (
    (await isLimited(`invite-rsvp:${submitterHash}`, `invite-rsvp:${submitterHash}`, RSVP_LIMIT, RSVP_WINDOW_MS)) ||
    (await isLimited(`invite-rsvp-token:${tokenHash}`, `invite-rsvp-token:${tokenHash}`, RSVP_LIMIT * 4, RSVP_WINDOW_MS))
  ) {
    return publicApiError("Wait a moment, then try again.", "RATE_LIMITED", 429, { retryable: true });
  }

  try {
    const saved = await rsvpStore().upsert(
      resolved.planId,
      submitterHash,
      displayName,
      status,
      undefined,
      userId,
      resolved.startTime,
    );
    const replaced = guest ? null : await retireGuestReply(request, resolved.planId);
    const summary = replaced ? await rsvpStore().summarize(resolved.planId) : saved.summary;
    const statusChanged = saved.statusChanged && replaced !== status;
    if (statusChanged) deferPlanRsvpNotice(resolved.planId, status);
    // A Going RSVP seats the guest in the crew, so the seat that crosses the
    // crew-night threshold carries the same receipt the join does. A plan
    // read that fails costs the beacon, never the RSVP.
    let crewCommitted: PlanCrewCommittedReceipt | undefined;
    if (saved.membership && replaced !== "going") {
      const state = await planStateResult(resolved.planId).catch(() => null);
      crewCommitted = state?.ok ? planCrewCommittedReceipt(state.plan) : undefined;
    }
    // A first name is a place on the guest list, not a session on the Plan.
    const membership = guest ? null : saved.membership;
    const response = jsonNoStore(
      {
        summary,
        isUpdate: saved.isUpdate || replaced !== null,
        ...(membership ?? {}),
        ...(crewCommitted ? { crewCommitted } : {}),
      },
      { status: 200 },
    );
    if (guest) return guest.remember(response);
    return membership
      ? attachPlanMemberSession(response, request, resolved.planId, membership.memberToken)
      : response;
  } catch (err) {
    return rsvpFailure(err);
  }
}
