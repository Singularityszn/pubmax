import { signedInActionFetch } from "@/lib/authedFetch";
import { endGuestPlanAsk, guestPlanAsked } from "@/lib/guestPlanAsk";
import { forgetGuestPlan } from "@/lib/guestPlanDevice";
import { planAccountClaimEvent } from "@/lib/planSessionCapability";
import { discardBody } from "@/lib/responseBody";

/**
 * Hands one Plan this browser saved with no account to the signed-in account,
 * at its person's ask. The member cookie proves the browser, so the server
 * refuses any other browser, and the request names the Plan, so the server
 * refuses a claim nobody asked for. An answer that cannot change is the last
 * ask for that Plan. False means the Plan stayed as it was.
 */
export async function keepGuestPlan(planId: string): Promise<boolean> {
  const response = await signedInActionFetch(`/api/plans/${planId}/session`, {
    method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify({ keep: planId }),
  }).catch(() => null);
  if (!response) return false;
  discardBody(response);
  if (response.ok) window.dispatchEvent(new Event(planAccountClaimEvent(planId)));
  if (response.ok || [403, 404, 409].includes(response.status)) forgetGuestPlan(planId);
  return response.ok;
}

/**
 * After a sign-in: keeps only the Plan whose own "Sign in" line opened it, only
 * for the account that came through that sign-in, and only in time. Any other
 * sign-in on this browser takes nothing, so a second person who signs in here
 * does not walk off with the first person's Plans. The ask ends last, so the
 * Plan's line does not ask again while the claim is under way.
 */
export async function keepGuestPlanAskedFor(userId: string): Promise<void> {
  const ask = guestPlanAsked(userId);
  if (ask?.proved) await keepGuestPlan(ask.id);
  endGuestPlanAsk();
}
