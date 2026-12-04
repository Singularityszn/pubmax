import "server-only";

import { authUnavailableError, publicApiError } from "@/lib/apiError";
import { verifyCallerAuth } from "@/lib/authServer";
import { displayHandle } from "@/lib/handleDisplay";
import { profileStore } from "@/lib/profileStore";
import { hashActor } from "@/lib/supabase";

/** Who an invite reply is from: the row key and the name the guest list shows. */
export type InviteRsvpAccount = { userId: string; submitterHash: string; displayName: string };

/**
 * The RSVP row key for an account. It comes from the verified user id, never
 * from the body, so one account holds one reply per Plan on every device.
 */
export function inviteRsvpSubmitterHash(userId: string): string {
  return hashActor(`account:${userId}`);
}

/**
 * Every invite reply belongs to a signed-in account with a claimed handle, so
 * each reply is an active account. No verified account is a 401, no handle is
 * a 403, and a sign-in check or handle read that cannot answer is a retryable
 * 503, never a guess.
 */
export async function inviteRsvpAccount(
  request: Request,
): Promise<{ account: InviteRsvpAccount } | { response: Response }> {
  const verification = await verifyCallerAuth(request);
  if (verification.status === "unavailable") return { response: authUnavailableError() };
  if (verification.status !== "verified") {
    return { response: publicApiError("Sign in to reply.", "UNAUTHENTICATED", 401) };
  }
  const userId = verification.identity.id;
  let handle: string | null;
  try {
    handle = await profileStore().getHandleByUserId(userId);
  } catch {
    return {
      response: publicApiError("Couldn't check your handle. Try again.", "UNAVAILABLE", 503, { retryable: true }),
    };
  }
  if (!handle) {
    return { response: publicApiError("Choose a handle to reply.", "HANDLE_REQUIRED", 403) };
  }
  return { account: { userId, submitterHash: inviteRsvpSubmitterHash(userId), displayName: displayHandle(handle) } };
}
