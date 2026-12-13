// RSVP on a plan's public invite page. POST needs the invite link and a
// signed-in account with a handle (lib/planInviteRsvpAccount.server.ts).
// Host removal of a guest row lives under /api/plans/[id]/invite-rsvp so the
// path-scoped HttpOnly member cookie can authorize after a hard invite open.

import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson, RequestBodyTooLargeError, requireJsonObject } from "@/lib/boundedRequest.server";
import { socialFreezeResponse } from "@/lib/opsFreeze";
import { isLimited } from "@/lib/pintDrops";
import { isRsvpStatus } from "@/lib/planInvite";
import { inviteRsvpAccount } from "@/lib/planInviteRsvpAccount.server";
import { resolveClassicInvitePlan } from "@/lib/planInviteResolve";
import {
  PlanCrewFullError,
  PlanHostCannotRsvpError,
  PlanInviteMembershipMismatchError,
  RsvpCapExceededError,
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
  if (await isLimited(key, key, 60, undefined, { read: true })) return publicApiError("Too many requests, slow down.", "RATE_LIMITED", 429, { retryable: true });
  const { token } = await params;
  const resolved = await resolveClassicInvitePlan(token);
  if ("response" in resolved) return resolved.response;
  try {
    return jsonNoStore({ summary: await rsvpStore().summarize(resolved.planId) });
  } catch {
    return publicApiError("RSVPs are unavailable.", "UNAVAILABLE", 503, { retryable: true });
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ token: string }> }): Promise<Response> {
  const frozen = socialFreezeResponse();
  if (frozen) return frozen;

  const limiterKey = `plan-invite-rsvp:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey, 30)) {
    return publicApiError("Too many requests, slow down.", "RATE_LIMITED", 429, { retryable: true });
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

  const caller = await inviteRsvpAccount(request);
  if ("response" in caller) return caller.response;
  const { submitterHash, displayName } = caller.account;

  const { token } = await params;
  const resolved = await resolveClassicInvitePlan(token);
  if ("response" in resolved) return resolved.response;

  const tokenHash = hashActor(token);
  // Per-account and per-invite budgets.
  if (
    (await isLimited(`invite-rsvp:${submitterHash}`, `invite-rsvp:${submitterHash}`, RSVP_LIMIT, RSVP_WINDOW_MS)) ||
    (await isLimited(`invite-rsvp-token:${tokenHash}`, `invite-rsvp-token:${tokenHash}`, RSVP_LIMIT * 4, RSVP_WINDOW_MS))
  ) {
    return publicApiError("Too many RSVPs, slow down.", "RATE_LIMITED", 429, { retryable: true });
  }

  try {
    const { summary, isUpdate, statusChanged, membership } = await rsvpStore().upsert(
      resolved.planId,
      submitterHash,
      displayName,
      status,
      undefined,
      caller.account.userId,
    );
    if (statusChanged) deferPlanRsvpNotice(resolved.planId, status);
    // A Going RSVP seats the guest in the crew, so the seat that crosses the
    // crew-night threshold carries the same receipt the join does. A plan
    // read that fails costs the beacon, never the RSVP.
    let crewCommitted: PlanCrewCommittedReceipt | undefined;
    if (membership) {
      const state = await planStateResult(resolved.planId).catch(() => null);
      crewCommitted = state?.ok ? planCrewCommittedReceipt(state.plan) : undefined;
    }
    const response = jsonNoStore(
      {
        summary,
        isUpdate,
        ...(membership ?? {}),
        ...(crewCommitted ? { crewCommitted } : {}),
      },
      { status: 200 },
    );
    return membership
      ? attachPlanMemberSession(response, request, resolved.planId, membership.memberToken)
      : response;
  } catch (err) {
    if (err instanceof UnknownPlanError) {
      return publicApiError("This invite link isn't valid.", "NOT_FOUND", 404);
    }
    if (err instanceof RsvpCapExceededError) {
      return publicApiError("This guest list is full.", "CONFLICT", 409);
    }
    if (err instanceof PlanCrewFullError) {
      return publicApiError("This Plan's crew is full.", "PLAN_CREW_FULL", 409);
    }
    if (err instanceof PlanInviteMembershipMismatchError) {
      return publicApiError("That RSVP belongs to another Plan member.", "PLAN_INVITE_RSVP_FORBIDDEN", 403);
    }
    if (err instanceof PlanHostCannotRsvpError) {
      return publicApiError("Host is already in this Plan.", "PLAN_HOST_CANNOT_RSVP", 409);
    }
    console.error("[invite-rsvp] POST failed:", err instanceof Error ? err.stack || err.message : err);
    return publicApiError("RSVPs are unavailable.", "UNAVAILABLE", 503, { retryable: true });
  }
}
