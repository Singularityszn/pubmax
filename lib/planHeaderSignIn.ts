import { PLAN_DRAFT_KEY, PLAN_DRAFT_V2_KEY } from "@/lib/planDraftStorage";
import { keepGuestPlanForSignIn, PLAN_SIGN_IN_KEY } from "@/lib/planSignIn";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";

/** The header can leave Plan without going through Save. Preserve only this
 * tab's guest handoff. Never replace a pending Save or claim another account. */
export function keepPlanAtHeaderSignIn(pathname: string | null): void {
  if (pathname !== "/plan") return;
  const local = safeLocalStorage();
  const session = safeSessionStorage();
  if (!local || !session) return;
  try {
    if (local.getItem("pubmax_account_owner") || session.getItem("pubmax:tab-account-owner:v1")) return;
    if (session.getItem(PLAN_SIGN_IN_KEY)) return;
    if (!session.getItem(PLAN_DRAFT_V2_KEY) && !session.getItem(PLAN_DRAFT_KEY)) return;
    keepGuestPlanForSignIn(local, session);
  } catch {
    // Storage can be blocked. The header must still open sign-in.
  }
}
