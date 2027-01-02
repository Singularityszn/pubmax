// Public invite writes require a classic plan. Crew-bound or missing plans
// return 404. A public-page redirect must not authorise crew RSVPs or reactions.

import { publicApiError } from "@/lib/apiError";
import { nightTakesNoReplies } from "@/lib/planNightOver.server";
import { planStateResult, resolvePlanIdByInviteToken } from "@/lib/planStore";

export type ResolvedInvitePlan =
  | { planId: string; startTime: string; over: boolean }
  | { response: Response };

/**
 * Resolve a public invite token to a classic (non-Crew-bound) plan id, or a
 * ready-to-return Response. Store outages stay 503; unknown / Crew-bound stay 404.
 */
export async function resolveClassicInvitePlan(token: string, expectedStart?: unknown): Promise<ResolvedInvitePlan> {
  const lookup = await resolvePlanIdByInviteToken(token);
  if (!lookup.ok) {
    return { response: publicApiError("We couldn't open this invite.", "UNAVAILABLE", 503, { retryable: true }) };
  }
  if (!lookup.planId) {
    return { response: publicApiError("This invite link doesn't work.", "NOT_FOUND", 404) };
  }
  const state = await planStateResult(lookup.planId);
  if (!state.ok) {
    return { response: publicApiError("We couldn't open this invite.", "UNAVAILABLE", 503, { retryable: true }) };
  }
  if (!state.plan) {
    return { response: publicApiError("This invite link doesn't work.", "NOT_FOUND", 404) };
  }
  if (expectedStart !== undefined && (typeof expectedStart !== "string" ||
    Date.parse(expectedStart) !== Date.parse(state.plan.plan.startTime))) {
    return { response: publicApiError("Check the new meeting time before you reply.", "PLAN_TIME_CHANGED", 409) };
  }
  // The reply store answers for a cancelled plan, which is not a night that happened.
  const over = state.plan.plan.status === "abandoned" ? false : await nightTakesNoReplies(state.plan);
  if (over === null) {
    return { response: publicApiError("We couldn't open this invite.", "UNAVAILABLE", 503, { retryable: true }) };
  }
  return { planId: lookup.planId, startTime: state.plan.plan.startTime, over };
}
