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
// THE REQUEST IS SHARED (F-34). Three surfaces ask this one endpoint about one
// Plan - the route, the crew and the Night Mode card - and each one used to
// hold its own request, so a plan page issued the same heavy GET two or three
// times at mount and again on every capability change. `readPlanMemberResult`
// is the per-plan `inFlight` promise the invite token got in the same commit
// (`lib/planInviteTokenClient.ts`), and it is the ONE place that fetch is
// written down.

import { useCallback, useEffect, useState, useSyncExternalStore, type Dispatch, type SetStateAction } from "react";

import {
  parsePlanCapabilitySnapshot,
  planCapabilityEvent,
  readPlanCapabilitySnapshot,
  fetchPlanSeat,
} from "@/lib/planSessionCapability";
import {
  readProviderAnsweredAccountSignal,
  readSupabaseSessionSignal,
  subscribeProviderIdentityRevision,
} from "@/lib/authProviderRevision";
import { discardBody } from "@/lib/responseBody";

type MemberResult = { state: "received"; body: unknown } | { state: "unavailable" | "refused" };
const inFlight = new Map<string, { viewer: AbortSignal; capability: string; request: Promise<MemberResult> }>();

async function requestMember(planId: string, viewer: AbortSignal): Promise<MemberResult> {
  try {
    const response = await fetchPlanSeat(`/api/plans/${planId}`, { cache: "no-store" });
    if (!response.ok) {
      discardBody(response);
      const temporary = response.status >= 500 || response.status === 408 || response.status === 429;
      return { state: temporary ? "unavailable" : "refused" };
    }
    const body: unknown = await response.json();
    return viewer.aborted ? { state: "unavailable" } : { state: "received", body };
  } catch {
    return { state: "unavailable" };
  }
}

/** Share the initial member read. A realtime notification needs a fresh answer. */
export function readPlanMemberResult(planId: string, mode: "shared" | "refresh" = "shared"): Promise<MemberResult> {
  const viewer = readSupabaseSessionSignal();
  if (mode === "refresh") return requestMember(planId, viewer);
  const capability = readPlanCapabilitySnapshot(planId);
  const pending = inFlight.get(planId);
  if (pending?.viewer === viewer && pending.capability === capability) return pending.request;
  const request = requestMember(planId, viewer).finally(() => {
    if (inFlight.get(planId)?.request === request) inFlight.delete(planId);
  });
  inFlight.set(planId, { viewer, capability, request });
  return request;
}

export async function readPlanMemberProjection(planId: string): Promise<unknown> {
  const result = await readPlanMemberResult(planId);
  return result.state === "received" ? result.body : null;
}

/** Forget one Plan's shared read, so the next caller issues a fresh one. */
export function clearPlanMemberProjectionRead(planId: string): void {
  inFlight.delete(planId);
}

const ROUTE_CHANGED_EVENT = "pubmax:plan-route-changed";

/** The route changed on this page, so every surface that shows this Plan reads it again. */
export function announcePlanRouteChanged(planId: string): void {
  clearPlanMemberProjectionRead(planId);
  window.dispatchEvent(new CustomEvent(ROUTE_CHANGED_EVENT, { detail: { planId } }));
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
  useEffect(() => {
    let active = true;
    const run = () => read(() => active && !viewer.aborted);
    const onRouteChanged = (event: Event) => {
      if ((event as CustomEvent<{ planId?: string }>).detail?.planId === planId) run();
    };
    run();
    window.addEventListener(ROUTE_CHANGED_EVENT, onRouteChanged);
    return () => {
      active = false;
      window.removeEventListener(ROUTE_CHANGED_EVENT, onRouteChanged);
    };
  }, [capabilityToken, planId, read, viewer]);
}

/**
 * Member data that belongs to the account that read it. After an account
 * change it reads as null until the new account's own read lands, so a failed
 * or slow read never leaves the previous member's Plan on screen.
 */
export function useAccountScopedState<T>(): [T | null, Dispatch<SetStateAction<T | null>>] {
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
  return [held.account === account ? held.value : null, set];
}
