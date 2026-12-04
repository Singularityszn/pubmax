import { captureProviderAccount } from "@/lib/authProviderRevision";

/** The signed-in account at the start of an invite action, RSVP fallback, or RSVP replay. */
export type InviteAccountGuard = {
  /** False after that account changes, so the caller drops the request or its result. */
  same(): boolean;
};

/**
 * Capture the signed-in account id.
 * Pass the screen's account id when the action starts from a rendered account.
 * The provider account is always captured, and its id never leaves the provider module.
 */
export function captureInviteAccount(readAccount?: () => string | null): InviteAccountGuard {
  const provider = captureProviderAccount();
  const accountId = readAccount?.() ?? null;
  const watchCaller = readAccount != null;
  return {
    same() {
      if (!provider.same()) return false;
      return !watchCaller || readAccount() === accountId;
    },
  };
}
