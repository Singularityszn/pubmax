import { authedActionFetch } from "@/lib/authedFetch";
import type { AccountPlanRecap, PendingPlanRecap } from "@/lib/planRecap";
import {
  beginRecapWrite,
  confirmRecapWrite,
  readRecapSyncState,
  recapAccount,
  recapWords,
  validatePendingPlanRecap,
} from "@/lib/planRecap";
import { discardBody } from "@/lib/responseBody";

/** Debounce caption edits so typing does not burn the write rate limit. */
export const PENDING_PLAN_RECAP_SYNC_DEBOUNCE_MS = 900;

/**
 * Best-effort park of a device draft under the signed-in owner scope so a
 * reload on this account can resume. The local draft remains the source of
 * truth until claim or save. Opening a recap that has not changed writes
 * nothing, so it never replaces the revision another device holds.
 */
export async function syncPendingPlanRecapToAccount(
  recap: PendingPlanRecap,
  signal?: AbortSignal,
): Promise<boolean> {
  const safe = validatePendingPlanRecap(recap);
  if (!safe) return false;
  const account = recapAccount();
  const state = readRecapSyncState(safe, account);
  // Another account's draft moves only when the person chooses to bring it.
  if (!account || (state.owner !== null && state.owner !== account)) return false;
  if (state.synced && state.settled === recapWords(safe)) return true;
  const write = beginRecapWrite(safe);
  try {
    const response = await authedActionFetch("/api/me/pending-plan-recaps", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ recap: safe, writeId: write.writeId, known: write.known }),
      signal,
    }, { requiresIdentity: true });
    if (!response.ok) {
      discardBody(response);
      return false;
    }
    const body = await response.json() as { draft?: Partial<AccountPlanRecap> };
    if (typeof body.draft?.revision === "string") confirmRecapWrite(safe, write, body.draft.revision);
    return true;
  } catch {
    return false;
  }
}

/** Drop the account copy only while it is one of the revisions this account resolved on this device. */
export async function discardPendingPlanRecapFromAccount(
  planId: string,
  completionId: string,
  revisions = readRecapSyncState({ planId, completionId }).resolved,
): Promise<boolean> {
  if (revisions.length === 0) return false;
  try {
    const response = await authedActionFetch("/api/me/pending-plan-recaps", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "discard", completionId, known: revisions }),
      keepalive: true,
    }, { requiresIdentity: true });
    discardBody(response);
    return response.ok;
  } catch {
    return false;
  }
}

/**
 * Which copy of a recap this phone shows. No clock and no words decide: the
 * account copy is newer only when it is a revision this phone never had.
 */
export function choosePendingPlanRecap(input: {
  local: PendingPlanRecap | null;
  owned: AccountPlanRecap | null;
  typedDuringRead: boolean;
}): { recap: PendingPlanRecap | null; discardOwned: boolean; adoptOwned: boolean } {
  const { local, owned, typedDuringRead } = input;
  if (!owned) return { recap: local, discardOwned: false, adoptOwned: false };
  const state = readRecapSyncState(owned);
  if (state.resolved.includes(owned.revision)) return { recap: local, discardOwned: true, adoptOwned: false };
  if (!local) return { recap: owned, discardOwned: false, adoptOwned: true };
  const localWords = recapWords(local);
  const sameRecap = local.completionId === owned.completionId;
  if (sameRecap && localWords === recapWords(owned)) return { recap: local, discardOwned: false, adoptOwned: true };
  const localSafe = !sameRecap || localWords === state.settled || localWords === state.seed;
  const takeOwned = !typedDuringRead && !state.known.includes(owned.revision) && localSafe;
  return { recap: takeOwned ? owned : local, discardOwned: false, adoptOwned: takeOwned };
}
