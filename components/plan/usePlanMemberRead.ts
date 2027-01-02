"use client";

// THE PLAN READ FOLLOWS THE CAPABILITY (core-loop battle test M01, M02).
//
// Every plan surface server-renders the privacy-safe preview and upgrades
// itself through the capability-gated GET /api/plans/[id]. That upgrade read
// used to run once, at mount, so a capability arriving any later than the first
// read changed nothing on screen:
//
//   M01 a host opening their own plan on a second device read before the seat
//       claim had landed, so the claim that bound their seat a moment later
//       left them looking at the invitee teaser until they reloaded.
//   M02 a guest who tapped "I'm in" got their crew row while the route beside
//       it still said "The full route reveals once you join the crew".
//
// Read at mount and whenever the capability changes. Each effect setup needs
// a live subscriber, including Strict Mode's replay after cleanup. Concurrent
// subscribers share the request through readPlanMemberResult below.
//
// Restoring the session is deliberately NOT this hook's job. It belongs to the
// surfaces that own a session lane and gate it on `identityResolved`, because
// asking before identity has resolved cannot spend the recovery write.
//
// THE REQUEST IS SHARED (F-34). Every surface that shows a Plan asks
// `lib/planMemberRead.ts`, the ONE place that fetch is written down, and one
// view of the page sends it once. A surface that must have the latest answer
// (a realtime event, the poll, the moment after a write) asks with "refresh".

import { useCallback, useEffect, useState, useSyncExternalStore, type Dispatch, type SetStateAction } from "react";

import {
  parsePlanCapabilitySnapshot,
  planCapabilityEvent,
  readPlanCapabilitySnapshot,
} from "@/lib/planSessionCapability";
import {
  readProviderAnsweredAccountSignal,
  readProviderAuthState,
  readSupabaseSessionSignal,
  subscribeProviderIdentityRevision,
} from "@/lib/authProviderRevision";
import { hasStoredBrowserSession } from "@/lib/authClient";
import { browserLocalStorage } from "@/components/auth/browserAuthAttempt";
import { useMemberPlanReach } from "@/components/plan/useMemberPlanForShare";
import { PLAN_READ_CHANGED, readPlanMember, rereadPlanMember, watchPlanMember, type PlanMemberResult } from "@/lib/planMemberRead";

/** This view's answer, or with "refresh" a new one for a caller that heard of a change. */
export function readPlanMemberResult(planId: string, mode: "shared" | "refresh" = "shared"): Promise<PlanMemberResult> {
  return mode === "refresh" ? rereadPlanMember(planId) : readPlanMember(planId);
}

/** A stop or the viewer's place on the plan can change while the page is away. */
export function usePlanRefreshOnReturn(planId: string, active: boolean) {
  const refresh = useCallback(() => readPlanMemberResult(planId, "refresh"), [planId]);
  useEffect(() => {
    if (!active) return;
    const onReturn = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onReturn);
    window.addEventListener("online", onReturn);
    window.addEventListener("focus", onReturn);
    return () => {
      document.removeEventListener("visibilitychange", onReturn);
      window.removeEventListener("online", onReturn);
      window.removeEventListener("focus", onReturn);
    };
  }, [active, refresh]);
  return refresh;
}

export async function readPlanMemberProjection(planId: string, mode?: "refresh"): Promise<unknown> {
  const result = await readPlanMemberResult(planId, mode);
  return result.state === "received" ? result.body : null;
}

/** The Plan changed on this page, so every surface that shows it reads it again. A PATCH answer is not enough: it has no invite token. */
export function announcePlanRouteChanged(planId: string): void {
  void rereadPlanMember(planId);
  window.dispatchEvent(new CustomEvent(PLAN_READ_CHANGED, { detail: { planId } }));
}

/** The live capability token for one Plan, or "" while there is none. */
function usePlanCapabilityToken(planId: string): string {
  const tokenEvent = planCapabilityEvent(planId);
  const snapshot = useSyncExternalStore(
    (onChange) => {
      window.addEventListener(tokenEvent, onChange);
      return () => {
        window.removeEventListener(tokenEvent, onChange);
      };
    },
    () => readPlanCapabilitySnapshot(planId),
    () => "|0|",
  );
  return parsePlanCapabilitySnapshot(snapshot).token;
}

/** A stored session with no word from the provider yet: the account is on its way. */
function accountOnItsWay(): boolean {
  return readProviderAuthState("supabase") === "unresolved" && hasStoredBrowserSession(browserLocalStorage());
}

/**
 * Run `read` at mount, and again whenever the capability changes under it or
 * this page changes the route.
 *
 * `read` is handed an `isActive` probe rather than an AbortSignal because both
 * callers own their own request and only need to know whether their answer is
 * still wanted. It must be stable (useCallback), or every render re-reads.
 */
export function usePlanMemberRead(
  planId: string,
  read: (isActive: () => boolean) => void,
): void {
  const capabilityToken = usePlanCapabilityToken(planId);
  const viewer = useSyncExternalStore(subscribeProviderIdentityRevision, readSupabaseSessionSignal, readSupabaseSessionSignal);
  const waiting = useSyncExternalStore(subscribeProviderIdentityRevision, accountOnItsWay, () => true);
  useEffect(() => watchPlanMember(planId), [planId]);
  useEffect(() => {
    // A read sent before the account arrives names no account, so a claimed
    // seat reads as a stranger and the answer is thrown away. Wait for the account.
    if (waiting) return;
    let active = true;
    const run = () => read(() => active && !viewer.aborted);
    const onRouteChanged = (event: Event) => {
      if ((event as CustomEvent<{ planId?: string }>).detail?.planId === planId) run();
    };
    run();
    window.addEventListener(PLAN_READ_CHANGED, onRouteChanged);
    return () => {
      active = false;
      window.removeEventListener(PLAN_READ_CHANGED, onRouteChanged);
    };
  }, [capabilityToken, planId, read, viewer, waiting]);
}

/**
 * Member data that belongs to the account that read it. After an account
 * change it reads as null until the new account's own read lands, so a failed
 * or slow read never leaves the previous member's Plan on screen.
 */
export function useAccountScopedState<T>(): [T | null, Dispatch<SetStateAction<T | null>>] {
  const { reach } = useMemberPlanReach();
  const account = useSyncExternalStore(
    subscribeProviderIdentityRevision,
    readProviderAnsweredAccountSignal,
    readProviderAnsweredAccountSignal,
  );
  const [held, setHeld] = useState<{ account: AbortSignal; value: T | null }>({ account, value: null });
  const set = useCallback((next: SetStateAction<T | null>) => {
    const owner = readProviderAnsweredAccountSignal();
    setHeld((current) => {
      const previous = current.account === owner ? current.value : null;
      const value = typeof next === "function" ? (next as (value: T | null) => T | null)(previous) : next;
      return { account: owner, value };
    });
  }, []);
  // A refusal must also erase the cached value before the same account retries.
  const denied = reach === "gone" || reach === "refused";
  if (denied && held.value !== null) setHeld({ account, value: null });
  return [!denied && held.account === account ? held.value : null, set];
}
