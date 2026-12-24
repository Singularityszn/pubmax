import { authedActionFetch } from "@/lib/authedFetch";
import type { PendingPlanRecap } from "@/lib/planRecap";
import {
  accountRecapResolvedHere,
  noteKnownRecapWords,
  readKnownRecapWords,
  recapWords,
  validatePendingPlanRecap,
} from "@/lib/planRecap";

/** Debounce caption edits so typing does not burn the write rate limit. */
export const PENDING_PLAN_RECAP_SYNC_DEBOUNCE_MS = 900;

/**
 * Best-effort park of a device draft under the signed-in owner scope so a
 * reload on this account can resume. Unsigned callers get a quiet 401; the
 * local draft remains the source of truth until claim or save.
 */
export async function syncPendingPlanRecapToAccount(
  recap: PendingPlanRecap,
  signal?: AbortSignal,
): Promise<boolean> {
  const safe = validatePendingPlanRecap(recap);
  if (!safe) return false;
  // Noted before the request, because an aborted request can still land.
  const known = noteKnownRecapWords(safe);
  try {
    const response = await authedActionFetch("/api/me/pending-plan-recaps", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ recap: safe, known }),
      signal,
    }, { requiresIdentity: true });
    if (response.ok) noteKnownRecapWords(safe, true);
    return response.ok;
  } catch {
    return false;
  }
}

/** Drop the account copy only while it holds words this device already had. */
export async function discardPendingPlanRecapFromAccount(planId: string, completionId: string): Promise<boolean> {
  const known = readKnownRecapWords(planId, completionId).words;
  try {
    const response = await authedActionFetch("/api/me/pending-plan-recaps", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "discard", completionId, known }),
      keepalive: true,
    }, { requiresIdentity: true });
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Which copy of a recap this phone shows. No clock decides: the account copy is
 * newer only when it holds words this phone never had.
 */
export function choosePendingPlanRecap(input: {
  local: PendingPlanRecap | null;
  owned: PendingPlanRecap | null;
  typedDuringRead: boolean;
}): { recap: PendingPlanRecap | null; discardOwned: boolean } {
  const { local, owned, typedDuringRead } = input;
  if (!owned) return { recap: local, discardOwned: false };
  const known = readKnownRecapWords(owned.planId, owned.completionId);
  const ownedWords = recapWords(owned);
  const seen = known.words.includes(ownedWords);
  if (seen && accountRecapResolvedHere(owned.planId, owned.completionId)) {
    return { recap: local, discardOwned: true };
  }
  if (!local) return { recap: owned, discardOwned: false };
  const localWords = recapWords(local);
  const localSettled = local.completionId !== owned.completionId || localWords === known.settled;
  const takeOwned = !typedDuringRead && !seen && localWords !== ownedWords && localSettled;
  return { recap: takeOwned ? owned : local, discardOwned: false };
}
