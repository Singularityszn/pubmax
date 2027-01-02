import { claimedAuthAttemptId } from "@/lib/authRedirect";
import { safeLocalStorage } from "@/lib/safeStorage";

/** How long after an account's first verification its sign-in still counts as the sign-up. */
const USER_SIGNED_UP_WINDOW_MS = 5 * 60_000;

/**
 * Whether a SIGNED_IN is the account's sign-up. Anchored on `confirmed_at`,
 * which Supabase sets at the first successful verification, never on
 * `created_at`: an email link creates the user when it is REQUESTED, so a
 * reader who opens it seven minutes later would never count as signed up.
 */
export function isUserSignUp(
  user: { id: string; confirmed_at?: string | null },
  now: number,
  priorOwner: string | null,
  returningAttempt: string | null,
): boolean {
  const confirmedAt = Date.parse(user.confirmed_at ?? "");
  if (!Number.isFinite(confirmedAt) || now - confirmedAt >= USER_SIGNED_UP_WINDOW_MS) return false;
  // Supabase can notify both tabs before either has bound the account.
  // During the exchange only the tab handling that callback reports it.
  const claimed = claimedAuthAttemptId(safeLocalStorage(), now);
  return claimed ? claimed === returningAttempt : priorOwner !== user.id;
}

/**
 * One sign-in reaches every open tab, and each announces it. The tab the person
 * is looking at counts it, or the tab that handled the email link.
 */
export function countsSignIn(returningAttempt: string | null): boolean {
  return returningAttempt !== null || document.visibilityState === "visible";
}
