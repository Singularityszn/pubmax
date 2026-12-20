"use client";

import { createContext, createElement, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { useAuth } from "@/components/auth/authContext";
import { readSupabaseSessionSignal, subscribeProviderIdentityRevision } from "@/lib/authProviderRevision";
import type { PlanMemberRole, PlanState } from "@/lib/plan";
import { isPlanPreviewProjection } from "@/lib/planPrivacy";
import { fetchPlanSeat, parsePlanCapabilitySnapshot, planCapabilityEvent, readPlanCapabilitySnapshot } from "@/lib/planSessionCapability";
import { discardBody } from "@/lib/responseBody";
import { subscribeToReconnectRecovery } from "@/lib/useReconnectRecovery";

type Read = { key: string; status: "ready"; plan: PlanState } | { key: string; status: "transient" | "refused" };
const MemberPlanContext = createContext<{ key: string; plan: PlanState | null; role: PlanMemberRole | null } | null>(null);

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
  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    void fetchPlanSeat(`/api/plans/${planId}`, { cache: "no-store", headers: { authorization: `Bearer ${token}` }, signal: controller.signal })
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
      }).catch(() => { if (!controller.signal.aborted && !viewer.aborted) setRead({ key, viewer, status: "transient" }); });
    return () => controller.abort();
  }, [planId, token, key, attempt, viewer]);
  const current = read?.key === key && read.viewer === viewer ? read : null;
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
