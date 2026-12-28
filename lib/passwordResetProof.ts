import { addressHash, AUTH_ATTEMPT_TTL_MS, forgetLinkSignIn, noteLinkSignIn, noteTabAttempt, noteTabSignIn } from "@/lib/guestPlanProof";
import { holdGuestPlanForLink, holdGuestPlanForTabSignIn, notePlanLinkOpened } from "@/lib/planSignIn";

type TabStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/**
 * This tab asked for a reset link, so its guest Plan waits for the account of that address, as it does
 * for a sign-in link. A reset link carries no attempt id, so the hash of the address stands in for one.
 */
export async function noteResetAsked(local: TabStorage | null, session: TabStorage | null, email: string): Promise<void> {
  const address = await addressHash(email);
  if (!address) return;
  const expiresAt = Date.now() + AUTH_ATTEMPT_TTL_MS;
  // Each request for one address has the same id, so an earlier reset must not prove this one.
  forgetLinkSignIn(local, address);
  noteTabAttempt(session, address, expiresAt, address);
  holdGuestPlanForLink(local, session, address, expiresAt, address);
}

/**
 * The person is on this tab, so the guest here is them, and so is the guest whose tab asked for this link
 * before `openedAt`, when the link opened this page. A request made since then is somebody else's.
 * Written before the session is installed. Returns the way back, for a session that was not.
 */
export async function noteResetSignIn(
  local: TabStorage | null, session: TabStorage | null,
  signedIn: { access_token: string; user: { email?: string | null } }, openedAt: number | null,
): Promise<() => void> {
  const token = signedIn.access_token;
  const address = await addressHash(signedIn.user.email);
  if (address) notePlanLinkOpened(local, session, { id: address, address });
  const takeBackLink = noteLinkSignIn(local, address ?? null, token, address, openedAt ?? null);
  noteTabSignIn(session, token, address);
  const takeBackPlan = holdGuestPlanForTabSignIn(local, session, token, address);
  return () => { takeBackPlan(); takeBackLink(); };
}
