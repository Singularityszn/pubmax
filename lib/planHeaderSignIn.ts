import { PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY, PLAN_ONBOARDING_ALTERNATIVE_KEY, planEarlierKey } from "@/lib/planDraftStorage";
import { hasPendingGuestSave, keepGuestPlanForSignIn, tabShowsPlan } from "@/lib/planSignIn";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";

/** The header can leave Plan without going through Save. Keep the Plan in this
 * tab the way Save does: for a first sign-in, or for the owner of this device.
 * Never replace a pending Save. */
export function keepPlanAtHeaderSignIn(pathname: string | null): void {
  if (pathname !== "/plan") return;
  const local = safeLocalStorage();
  const session = safeSessionStorage();
  if (!local || !session) return;
  try {
    if (hasPendingGuestSave(session, local.getItem("pubmax_account_owner"))) return;
    // A new tab shows the device's route before it has a draft of its own, and an empty planner can still restore an older Plan, also one that a closed tab left on the device.
    if ([PLAN_DRAFT_V2_KEY, PLAN_DRAFT_KEY, PLAN_ONBOARDING_ALTERNATIVE_KEY].every((key) => !session.getItem(key)) && !tabShowsPlan(session) && !local.getItem(planEarlierKey(null))) return;
    keepGuestPlanForSignIn(local, session);
  } catch {
    // Storage can be blocked. The header must still open sign-in.
  }
}
