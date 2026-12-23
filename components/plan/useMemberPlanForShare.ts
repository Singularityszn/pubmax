"use client";

import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { useAuth } from "@/components/auth/authContext";
import { readSupabaseSessionSignal, subscribeProviderIdentityRevision } from "@/lib/authProviderRevision";
import type { PlanMemberRole, PlanState } from "@/lib/plan";
import { isPlanPreviewProjection } from "@/lib/planPrivacy";
import { fetchPlanSeat, parsePlanCapabilitySnapshot, PLAN_SESSION_RESTORE_TIMEOUT_MS, planCapabilityEvent, readPlanCapabilitySnapshot } from "@/lib/planSessionCapability";
import { discardBody } from "@/lib/responseBody";
import { subscribeToReconnectRecovery } from "@/lib/useReconnectRecovery";

/** "unreached": no answer came. "refused": one came, and it did not open the plan. "gone": it says this person is not in the plan. */
type MemberPlanReach = "waiting" | "live" | "unreached" | "refused" | "gone";
type Read = { key: string; status: "ready"; plan: PlanState } | { key: string; status: "transient" | "refused"; gone?: boolean };
const MemberPlanContext = createContext<{ key: string; plan: PlanState | null; role: PlanMemberRole | null } | null>(null);
/** "reading": a member token's read is on its way. "failed": it answered transient or refused. */
export type MemberPlanReadStatus = "idle" | "reading" | "ready" | "failed";
const MemberPlanReadStatusContext = createContext<MemberPlanReadStatus>("idle");

const MemberPlanReachContext = createContext<{ reach: MemberPlanReach; retry: () => void }>({ reach: "waiting", retry: () => undefined });

/** The server refused this person the plan, or there is no plan. A 401 only asks for a fresh session. */
export function planIsGone(status: number): boolean {
  return status === 403 || status === 404;
}

export function MemberPlanProvider({ planId, children }: { planId: string; children?: ReactNode }) {
  const { user, accountRevision } = useAuth();
  const viewer = useSyncExternalStore(subscribeProviderIdentityRevision, readSupabaseSessionSignal, readSupabaseSessionSignal);
  const event = planCapabilityEvent(planId);
  const snapshot = useSyncExternalStore(
    onChange => { window.addEventListener(event, onChange); return () => window.removeEventListener(event, onChange); },
    () => readPlanCapabilitySnapshot(planId), () => "|0|",
  );
  const { token, role } = parsePlanCapabilitySnapshot(snapshot);
  const owner = `${user?.id ?? "guest"}:${accountRevision ?? 0}`;
  const key = JSON.stringify([planId, token, owner]);
  const [read, setRead] = useState<(Read & { viewer: AbortSignal }) | null>(null);
  const [attempt, setAttempt] = useState(0);
  const current = read?.key === key && read.viewer === viewer ? read : null;
  const settled = current?.status ?? null;
  const status: MemberPlanReadStatus = !token ? "idle" : !settled ? "reading" : settled === "ready" ? "ready" : "failed";
  const reach: MemberPlanReach = !current ? "waiting" : current.status === "ready" ? "live" : current.gone ? "gone" : current.status === "refused" ? "refused" : "unreached";
  const retry = useCallback(() => { setRead(null); setAttempt(value => value + 1); }, []);
  children = createElement(MemberPlanReadStatusContext.Provider, { value: status }, children);
  children = createElement(MemberPlanReachContext.Provider, { value: useMemo(() => ({ reach, retry }), [reach, retry]) }, children);
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    // Each send gets the restore deadline, so a read that never answers settles as transient.
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const arm = () => {
      clearTimeout(deadline);
      deadline = setTimeout(() => { controller.abort(); setRead({ key, viewer, status: "transient" }); }, PLAN_SESSION_RESTORE_TIMEOUT_MS);
    };
    void fetchPlanSeat(`/api/plans/${planId}`, { cache: "no-store", signal: controller.signal }, { seat: token, onStep: arm })
      .then(async response => {
        if (!response.ok) {
          discardBody(response);
          return { status: response.status === 429 || response.status >= 500 ? "transient" : "refused", gone: planIsGone(response.status) } as const;
        }
        const body: unknown = await response.json();
        // A read sent before the session settled answers the preview, so a token holder may ask again.
        if (isPlanPreviewProjection(body)) return { status: "transient", gone: true } as const;
        const plan = body as PlanState | null;
        return plan?.plan?.id === planId && Array.isArray(plan.stops)
          ? { status: "ready", plan } as const : { status: "transient" } as const;
      }).then(result => {
        if (!controller.signal.aborted && !viewer.aborted && parsePlanCapabilitySnapshot(readPlanCapabilitySnapshot(planId)).token === token) {
          setRead({ key, viewer, ...result });
        }
      }).catch(() => { if (!controller.signal.aborted && !viewer.aborted) setRead({ key, viewer, status: "transient" }); })
      .finally(() => clearTimeout(deadline));
    return () => { clearTimeout(deadline); controller.abort(); };
  }, [planId, token, key, attempt, viewer]);
  useEffect(() => {
    if (current?.status !== "transient") return;
    return subscribeToReconnectRecovery(retry);
  }, [current, retry]);
  const plan = current?.status === "ready" ? current.plan : null;
  return createElement(MemberPlanContext.Provider, { value: { key, plan, role: user ? role : null } }, children);
}

/** The plan a signed-in member read through their own seat, and what that seat may do. */
export function useMemberPlan() {
  const context = useContext(MemberPlanContext);
  return context?.plan && context.role ? { state: context.plan, role: context.role } : null;
}

export function useCompletedMemberPlan() {
  const member = useMemberPlan();
  return member && (member.state.plan.status === "completed" || member.state.ending) ? member : null;
}

export function useMemberPlanForShare(planId: string, token: string, owner: string): PlanState | null {
  const context = useContext(MemberPlanContext);
  return context?.key === JSON.stringify([planId, token, owner]) ? context.plan : null;
}

/** Where the page's member-token read stands, so a surface can wait on it and stop waiting when it settles. */
export function useMemberPlanReadStatus(): MemberPlanReadStatus {
  return useContext(MemberPlanReadStatusContext);
}

export function useMemberPlanReach() {
  return useContext(MemberPlanReachContext);
}
