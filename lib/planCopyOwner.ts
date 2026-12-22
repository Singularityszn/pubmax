import { hasStoredBrowserSession, storedBrowserSessionUser } from "@/lib/authClient";
import { providerOwnsSession, readProviderAuthState } from "@/lib/authProviderRevision";
import { readResumePersistedAccount } from "@/lib/authSessionResumeClient";
import { deviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { safeLocalStorage } from "@/lib/safeStorage";

/** The account of the session that this device holds, or null. It is not an answer yet: the server may refuse that session. */
export function heldSessionAccount(): string | null {
  const local = safeLocalStorage();
  return hasStoredBrowserSession(local) ? storedBrowserSessionUser(local) : readResumePersistedAccount(local);
}

/**
 * Whose saved plans and unsent check-ins this page may read or write: an
 * account, a guest (null), or nobody yet (undefined). Without signal the
 * session check never answers, so the session that this device still holds says
 * who is here.
 */
export function planCopyOwner(): string | null | undefined {
  const local = safeLocalStorage();
  const stamp = deviceAccountOwner(local);
  const state = readProviderAuthState("supabase");
  if (state === "authenticated") return providerOwnsSession("supabase", stamp) ? stamp : undefined;
  if (state === "signed-out") return null;
  const account = heldSessionAccount();
  if (account === null && !hasStoredBrowserSession(local)) return null;
  return stamp !== null && account === stamp ? stamp : undefined;
}
