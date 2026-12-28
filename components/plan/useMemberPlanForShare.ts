"use client";

import { createContext, createElement, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useAuth } from "@/components/auth/authContext";
import { readSupabaseSessionSignal, subscribeProviderIdentityRevision } from "@/lib/authProviderRevision";
import type { PlanMemberRole, PlanState } from "@/lib/plan";
import { isPlanPreviewProjection } from "@/lib/planPrivacy";
import { writePlanInviteToken } from "@/lib/planInviteTokenClient";
import { readPlanMember, rereadPlanMember, watchPlanMember, type PlanMemberResult } from "@/lib/planMemberRead";
import { parsePlanCapabilitySnapshot, PLAN_SESSION_RESTORE_TIMEOUT_MS, planCapabilityEvent, readPlanCapabilitySnapshot } from "@/lib/planSessionCapability";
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
  const asked = useRef(attempt);
  useEffect(() => {
    if (!token) return;
    let live = true;
    const settle = (result: { status: "ready"; plan: PlanState } | { status: "transient" | "refused"; gone?: boolean }) => {
      if (live && !viewer.aborted && parsePlanCapabilitySnapshot(readPlanCapabilitySnapshot(planId)).token === token) setRead({ key, viewer, ...result });
    };
    // A read that never answers settles as transient. A late answer still lands.
    const deadline = setTimeout(() => settle({ status: "transient" }), PLAN_SESSION_RESTORE_TIMEOUT_MS);
    // The page's one read (lib/planMemberRead.ts). Only a retry asks again.
    const retried = asked.current !== attempt;
    asked.current = attempt;
    const receive = (result: PlanMemberResult) => {
      if (!live || viewer.aborted || parsePlanCapabilitySnapshot(readPlanCapabilitySnapshot(planId)).token !== token) return;
      clearTimeout(deadline);
      if (result.state === "unavailable") return settle({ status: "transient" });
      if (result.state === "refused") return settle({ status: "refused", gone: planIsGone(result.status) });
      // A read sent before the session settled answers the preview, so a token holder may ask again.
      if (isPlanPreviewProjection(result.body)) {
        writePlanInviteToken(planId, null);
        return settle({ status: "transient", gone: true });
      }
      const plan = result.body as PlanState | null;
      settle(plan?.plan?.id === planId && Array.isArray(plan.stops) ? { status: "ready", plan } : { status: "transient" });
    };
    let refreshed = false;
    const stop = watchPlanMember(planId, result => {
      refreshed = true;
      receive(result);
    });
    void (retried ? rereadPlanMember(planId) : readPlanMember(planId)).then(result => {
      if (!refreshed) receive(result);
    });
    return () => { live = false; clearTimeout(deadline); stop(); };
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
