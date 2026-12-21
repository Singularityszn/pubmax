import { AUTH_ATTEMPT_TTL_MS, forgetLinkSignIn, noteLinkSignIn, noteTabAttempt } from "@/lib/guestPlanProof";
import { holdGuestPlanForLink, notePlanLinkOpened, tabHasPlanForLink } from "@/lib/planSignIn";

type TabStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** A reset link carries no attempt id, so a hash of the address stands in for one. The address itself is not kept. */
async function resetAttemptId(email: string | null | undefined): Promise<string | null> {
  if (!email) return null;
  try {
    const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`pubmax:password-reset:${email.trim().toLowerCase()}`));
    return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
  } catch {
    return null;
  }
}

/** This tab asked for a reset link, so its guest Plan waits for the account of that address, as it does for a sign-in link. */
export async function noteResetAsked(local: TabStorage | null, session: TabStorage | null, email: string): Promise<void> {
  const id = await resetAttemptId(email);
  if (!id) return;
  const expiresAt = Date.now() + AUTH_ATTEMPT_TTL_MS;
  // Each request for one address has the same id, so an earlier reset must not prove this one.
  forgetLinkSignIn(local, id);
  noteTabAttempt(session, id, expiresAt);
  if (tabHasPlanForLink(local, session)) holdGuestPlanForLink(local, session, id, expiresAt);
}

/** Written before the session is installed. Returns the way back, for a session that was not. */
export async function noteResetSignIn(
  local: TabStorage | null, session: TabStorage | null,
  signedIn: { access_token: string; user: { email?: string | null } },
): Promise<() => void> {
  const id = await resetAttemptId(signedIn.user.email);
  if (!id) return () => {};
  notePlanLinkOpened(local, session, id);
  return noteLinkSignIn(local, id, signedIn.access_token);
}
