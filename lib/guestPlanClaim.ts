import { signedInActionFetch } from "@/lib/authedFetch";
import { forgetGuestPlan, parseGuestPlans, readGuestPlansSnapshot } from "@/lib/guestPlanDevice";
import { planAccountClaimEvent } from "@/lib/planSessionCapability";
import { discardBody } from "@/lib/responseBody";

/**
 * Hands each Plan this browser saved with no account to the account that has
 * just signed in. The member cookie is the proof, so the server refuses any
 * other browser. An answer that cannot change is the last ask for that Plan.
 */
export async function claimGuestPlans(): Promise<void> {
  for (const planId of parseGuestPlans(readGuestPlansSnapshot()).ids) {
    const response = await signedInActionFetch(`/api/plans/${planId}/session`, { method: "PUT" }).catch(() => null);
    if (!response) return;
    discardBody(response);
    if (response.ok) window.dispatchEvent(new Event(planAccountClaimEvent(planId)));
    if (response.ok || [403, 404, 409].includes(response.status)) forgetGuestPlan(planId);
  }
}
