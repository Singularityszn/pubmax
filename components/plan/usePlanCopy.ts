"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";

import { useAuth } from "@/components/auth/authContext";
import { useMemberPlanReach, planIsGone } from "@/components/plan/useMemberPlanForShare";
import { hasStoredBrowserSession, storedBrowserSessionUser } from "@/lib/authClient";
import { providerOwnsSession, readProviderAuthState, subscribeProviderIdentityRevision } from "@/lib/authProviderRevision";
import { readResumePersistedAccount } from "@/lib/authSessionResumeClient";
import { deviceAccountOwner, subscribeDeviceIdentity } from "@/lib/deviceAccountIdentity";
import { dropEndedPlanCopies, dropPlanCopy, readPlanCopy, subscribePlanCopies, type PlanCopy } from "@/lib/planDeviceCopy";
import { isPlanPreviewProjection } from "@/lib/planPrivacy";
import { fetchPlanSeat, PLAN_SESSION_RESTORE_TIMEOUT_MS, restorePlanCapability } from "@/lib/planSessionCapability";
import { discardBody } from "@/lib/responseBody";
import { safeLocalStorage } from "@/lib/safeStorage";
import { subscribeToReconnectRecovery } from "@/lib/useReconnectRecovery";

const ASK_AGAIN_MS = 10_000;
const CHECK_COPY_MS = 60_000;

/**
 * Whose copies this page may read or write: an account, a guest (null), or
 * nobody yet (undefined). Without signal the session check never answers, so
 * the session that this device still holds says who is here.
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

function heldCopy(planId: string): string | null {
  const owner = planCopyOwner();
  const copy = owner === undefined ? null : readPlanCopy(safeLocalStorage(), planId, owner);
  return copy ? JSON.stringify(copy) : null;
}

function subscribe(onChange: () => void): () => void {
  const stops = [subscribePlanCopies(onChange), subscribeDeviceIdentity(onChange), subscribeProviderIdentityRevision(onChange)];
  return () => { for (const stop of stops) stop(); };
}

function dropOwn(planId: string): boolean {
  const state = readProviderAuthState("supabase");
  // A read sent before the session settled answers a member as a stranger.
  if (state !== "authenticated" && state !== "signed-out") return false;
  dropPlanCopy(safeLocalStorage(), planId);
  return true;
}

/** Only the plan's own answer says that this person has left it, or that it is deleted. A failed read says nothing. */
async function askWhetherGone(planId: string): Promise<boolean> {
  const response = await fetchPlanSeat(`/api/plans/${planId}`, { cache: "no-store" });
  if (!response.ok) discardBody(response);
  if (response.ok ? isPlanPreviewProjection(await response.json()) : planIsGone(response.status)) return dropOwn(planId);
  return false;
}

/**
 * This member's copy of the plan, while the live plan cannot be reached. Null
 * as soon as the live plan is here, and when this person has no copy.
 * `broken`: the live page could not draw, so the copy does not wait to be sure that there is no signal.
 */
export function usePlanCopy(planId: string, broken: boolean): { copy: PlanCopy | null; unreached: boolean } {
  const { identityResolved, identityUnavailable, retryIdentity } = useAuth();
  const { reach, retry } = useMemberPlanReach();
  const raw = useSyncExternalStore(subscribe, () => heldCopy(planId), () => null);
  const copy = useMemo(() => raw ? JSON.parse(raw) as PlanCopy : null, [raw]);
  // Once shown, the copy stays until the live plan is really here.
  const [unreached, setUnreached] = useState(false);
  const wanted = Boolean(copy) && reach !== "live";
  const reachNow = useRef(reach);

  useEffect(() => {
    reachNow.current = reach;
    if (reach === "gone") dropOwn(planId);
  }, [planId, reach]);

  // An open page must notice too that the plan is gone, or that the copy has ended.
  const held = raw !== null;
  useEffect(() => {
    if (!held) return;
    let active = true;
    const ask = () => {
      if (reach !== "live") return;
      void askWhetherGone(planId).then((gone) => { if (gone && active) retry(); }).catch(() => undefined);
    };
    const again = window.setInterval(() => {
      dropEndedPlanCopies(safeLocalStorage());
      if (document.visibilityState === "visible") ask();
    }, CHECK_COPY_MS);
    const stop = subscribeToReconnectRecovery(ask, { events: ["online", "visible", "focus"] });
    return () => { active = false; window.clearInterval(again); stop(); };
  }, [held, planId, reach, retry]);

  useEffect(() => {
    if (!wanted) return;
    let active = true;
    const show = () => { if (active) setUnreached(true); };
    void Promise.resolve().then(() => { if (!navigator.onLine) show(); });
    const slow = window.setTimeout(show, PLAN_SESSION_RESTORE_TIMEOUT_MS);
    window.addEventListener("offline", show);
    return () => {
      active = false;
      window.clearTimeout(slow);
      window.removeEventListener("offline", show);
    };
  }, [wanted]);

  useEffect(() => {
    if (!wanted || (!identityResolved && !identityUnavailable)) return;
    let active = true;
    const ask = () => {
      // Who is here was asked without signal, and nothing else asks again.
      if (!identityResolved) { retryIdentity(); return; }
      void restorePlanCapability(planId).then(async (seat) => {
        if (!active) return;
        if (!seat) await askWhetherGone(planId);
        else if (reachNow.current === "unreached") retry();
      }).catch(() => { if (active) setUnreached(true); });
    };
    if (identityResolved) ask();
    const again = window.setInterval(() => { if (document.visibilityState === "visible") ask(); }, ASK_AGAIN_MS);
    const stop = subscribeToReconnectRecovery(ask, { events: ["online", "visible", "focus"] });
    return () => { active = false; window.clearInterval(again); stop(); };
  }, [identityResolved, identityUnavailable, planId, retry, retryIdentity, wanted]);

  return { copy: wanted && (unreached || broken) && reach !== "refused" ? copy : null, unreached };
}
