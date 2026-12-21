"use client";

import { createContext, createElement, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { useAuth } from "@/components/auth/authContext";
import { readSupabaseSessionSignal, subscribeProviderIdentityRevision } from "@/lib/authProviderRevision";
import type { PlanMemberRole, PlanState } from "@/lib/plan";
import { isPlanPreviewProjection } from "@/lib/planPrivacy";
import { fetchPlanSeat, parsePlanCapabilitySnapshot, PLAN_SESSION_RESTORE_TIMEOUT_MS, planCapabilityEvent, readPlanCapabilitySnapshot } from "@/lib/planSessionCapability";
import { discardBody } from "@/lib/responseBody";
import { subscribeToReconnectRecovery } from "@/lib/useReconnectRecovery";

type Read = { key: string; status: "ready"; plan: PlanState } | { key: string; status: "transient" | "refused" };
const MemberPlanContext = createContext<{ key: string; plan: PlanState | null; role: PlanMemberRole | null } | null>(null);
/** "reading": a member token's read is on its way. "failed": it answered transient or refused. */
export type MemberPlanReadStatus = "idle" | "reading" | "ready" | "failed";
const MemberPlanReadStatusContext = createContext<MemberPlanReadStatus>("idle");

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
  children = createElement(MemberPlanReadStatusContext.Provider, { value: status }, children);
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
          return { status: response.status === 429 || response.status >= 500 ? "transient" : "refused" } as const;
        }
        const body: unknown = await response.json();
        // A read sent before the session settled answers the preview, so a token holder may ask again.
        if (isPlanPreviewProjection(body)) return { status: "transient" } as const;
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
    return subscribeToReconnectRecovery(() => { setRead(null); setAttempt(value => value + 1); });
  }, [current]);
  const plan = current?.status === "ready" ? current.plan : null;
  return createElement(MemberPlanContext.Provider, { value: { key, plan, role: user ? role : null } }, children);
}

export function useCompletedMemberPlan() {
  const context = useContext(MemberPlanContext);
  const state = context?.plan;
  if (!state || !context.role || (state.plan.status !== "completed" && !state.ending)) return null;
  return { state, role: context.role };
}

export function useMemberPlanForShare(planId: string, token: string, owner: string): PlanState | null {
  const context = useContext(MemberPlanContext);
  return context?.key === JSON.stringify([planId, token, owner]) ? context.plan : null;
}

/** Where the page's member-token read stands, so a surface can wait on it and stop waiting when it settles. */
export function useMemberPlanReadStatus(): MemberPlanReadStatus {
  return useContext(MemberPlanReadStatusContext);
}
