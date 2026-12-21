import { hasStoredBrowserSession, storedBrowserSessionUser } from "@/lib/authClient";
import { providerOwnsSession, readProviderAuthState } from "@/lib/authProviderRevision";
import { readResumePersistedAccount } from "@/lib/authSessionResumeClient";
import { deviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { safeLocalStorage } from "@/lib/safeStorage";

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
  const stored = hasStoredBrowserSession(local);
  const account = stored ? storedBrowserSessionUser(local) : readResumePersistedAccount(local);
  if (!stored && account === null) return null;
  return stamp !== null && account === stamp ? stamp : undefined;
}
