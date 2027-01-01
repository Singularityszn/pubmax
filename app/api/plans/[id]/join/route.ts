import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson, RequestBodyTooLargeError, requireJsonObject } from "@/lib/boundedRequest.server";
import { publicApiError } from "@/lib/apiError";
import { cleanCrewName } from "@/lib/crew";
import { inviteRsvpAccount } from "@/lib/planInviteRsvpAccount.server";
import { isLimited } from "@/lib/pintDrops";
import { isPlanId, type PlanState } from "@/lib/plan";
import { planCrewCommittedToken } from "@/lib/planCrewCommitted.server";
import { isClassicPlanInviteToken } from "@/lib/planCrewInviteUrl";
import {
  planStateResult,
  planStore,
  resolvePlanIdByInviteToken,
} from "@/lib/planStore";
import { nightTakesNoReplies } from "@/lib/planNightOver.server";
import { planCollaborationStore } from "@/lib/planCollaborationStore";
import { collaborationErrorResponse } from "@/lib/planCollaborationHttp";
import { attachPlanMemberSession } from "@/lib/planMemberCapability";
import { PLAN_IDEMPOTENCY_ERROR, planMutationIdempotencyKey } from "@/lib/planMutationHttp";
import { assertServerEnv } from "@/lib/serverEnv";
import { clientIp, hashIp } from "@/lib/supabase";

assertServerEnv();

// §4.10: the crew_committed receipt rides ONE seat per plan per night; the
// rule and its history live in lib/planCrewCommitted.server.ts.
const crewCommittedToken = planCrewCommittedToken;

/** A cancelled plan answers as its replies do: the link is dead, because no night happened. */
async function joinsClosed(state: PlanState): Promise<Response | null> {
  if (state.plan.status === "abandoned") return publicApiError("This invite link doesn't work.", "NOT_FOUND", 404);
  const over = await nightTakesNoReplies(state);
  if (over === null) return publicApiError("Plans aren't working right now. Try again.", "PLAN_JOIN_UNAVAILABLE", 503, { retryable: true });
  return over ? publicApiError("This night is over, so replies are closed.", "PLAN_CLOSED", 409, { retryable: false }) : null;
}

export async function POST(request: Request, context: RouteContext<"/api/plans/[id]/join">): Promise<Response> {
  const { id } = await context.params;
  if (!isPlanId(id)) return publicApiError("That plan doesn't exist.", "PLAN_NOT_FOUND", 404);
  const limiterKey = `plan-join:${id}:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey)) {
    return publicApiError("Wait a moment, then try again.", "PLAN_JOIN_RATE_LIMITED", 429, { retryable: true });
  }
  let body: Record<string, unknown>;
  try {
    body = requireJsonObject(await boundedJson(request));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }

  const idempotencyKey = planMutationIdempotencyKey(request, body);
  if (!idempotencyKey) return publicApiError(PLAN_IDEMPOTENCY_ERROR.error, PLAN_IDEMPOTENCY_ERROR.code, 400);
  const lookup = await planStateResult(id);
  if (!lookup.ok) return publicApiError("Plans aren't working right now. Try again.", "PLAN_JOIN_UNAVAILABLE", 503, { retryable: true });
  if (!lookup.plan) return publicApiError("That plan doesn't exist.", "PLAN_NOT_FOUND", 404);
  // Invite-only: a bare plan id must never join the crew or return PlanState.
  // Open join was an IDOR (know the UUID → read stops/names and stuff the crew).
  // Two invite shapes are accepted, and both grant ONE guest capability
  // (launch review 3.5): the guest may vote, propose, add a need and check in.
  // Saving route changes, deciding proposals, rotating the link, removing
  // RSVPs and completing the night stay with the host.
  //   - classic multi-use plans.invite_token (the link the host shares; old
  //     /plan/{id}#invite= links still land here)
  //   - collaboration one-use invite (PlanCollaborationPanel #invite=)
  const inviteToken =
    typeof body.inviteToken === "string" ? body.inviteToken.trim() : "";
  if (!inviteToken) {
    return publicApiError(
      "This Plan needs an invite link to join.",
      "PLAN_INVITE_REQUIRED",
      403,
    );
  }
  const caller = await inviteRsvpAccount(request);
  if ("response" in caller) return caller.response;
  const { userId } = caller.account;
  const name = cleanCrewName(caller.account.displayName);

  const closed = await joinsClosed(lookup.plan);
  if (isClassicPlanInviteToken(inviteToken)) {
    const resolved = await resolvePlanIdByInviteToken(inviteToken);
    if (!resolved.ok) {
      return publicApiError("Plans aren't working right now. Try again.", "PLAN_JOIN_UNAVAILABLE", 503, { retryable: true });
    }
    if (resolved.planId !== id) {
      return publicApiError("This invite link doesn't work.", "PLAN_INVITE_INVALID", 403);
    }
    if (closed) return closed;
    const result = await planStore().join(id, name, {
      collaborationAuthorized: true,
      idempotencyKey,
      userId,
    });
    if (!result.ok) {
      const status = result.error === "invalid" ? 400
        : result.error === "not_found" ? 404
          : result.error === "full" || result.error === "conflict" || result.error === "account_conflict" ? 409
            : 503;
      const error = result.error === "full" ? "This plan is full."
        : result.error === "invalid" ? "Could not join the Plan."
          : result.error === "not_found" ? "That plan doesn't exist."
            : result.error === "account_conflict" ? "This account is already in the Plan."
            : result.error === "conflict" ? "That request key was already used for a different join."
              : "Could not join the Plan.";
      return publicApiError(
        error,
        result.error === "error" ? "PLAN_JOIN_UNAVAILABLE"
          : result.error === "not_found" ? "PLAN_NOT_FOUND"
            : result.error === "full" ? "PLAN_CREW_FULL"
              : result.error === "account_conflict" ? "PLAN_ACCOUNT_ALREADY_MEMBER"
              : result.error === "conflict" ? "PLAN_IDEMPOTENCY_CONFLICT"
                : "PLAN_JOIN_INVALID",
        status,
        { retryable: result.error === "error" },
      );
    }
    return attachPlanMemberSession(
      jsonNoStore(
        {
          plan: result.plan,
          memberToken: result.memberToken,
          role: result.role,
          collaborationAuthorized: result.collaborationAuthorized,
          crewCommitted: crewCommittedToken(result.plan),
        },
        { status: 200 },
      ),
      request,
      id,
      result.memberToken,
    );
  }

  if (closed) return closed;
  const joined = await planCollaborationStore().redeemInviteAndJoin(
    id,
    inviteToken,
    name,
    new Date(),
    { idempotencyKey, userId },
  );
  if (!joined.ok) {
    if (joined.error === "account_conflict") {
      return publicApiError(
        "This account is already in the Plan.",
        "PLAN_ACCOUNT_ALREADY_MEMBER",
        409,
      );
    }
    if (joined.error === "full") {
      return publicApiError("This plan is full.", "PLAN_CREW_FULL", 409);
    }
    return collaborationErrorResponse(joined.error);
  }
  return attachPlanMemberSession(
    jsonNoStore(
      {
        ...joined,
        crewCommitted: crewCommittedToken(joined.plan),
      },
      { status: 200 },
    ),
    request,
    id,
    joined.memberToken,
  );
}
