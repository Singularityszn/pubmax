import { PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY, PLAN_ROUTE_DRAFT_KEY, PLAN_ROUTE_DRAFT_V2_KEY } from "@/lib/planDraftStorage";
import { hasPendingGuestSave, keepGuestPlanForSignIn } from "@/lib/planSignIn";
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
    // A new tab shows the saved route from the device before it has a draft of its own.
    const plans = [PLAN_DRAFT_V2_KEY, PLAN_DRAFT_KEY].some((key) => session.getItem(key))
      || [PLAN_ROUTE_DRAFT_V2_KEY, PLAN_ROUTE_DRAFT_KEY].some((key) => local.getItem(key));
    if (!plans) return;
    keepGuestPlanForSignIn(local, session);
  } catch {
    // Storage can be blocked. The header must still open sign-in.
  }
}
