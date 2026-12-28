"use client";

import { useMemo, useSyncExternalStore } from "react";
import dynamic from "next/dynamic";
import { useAuth } from "@/components/auth/authContext";
import { PlanAccountClaim, PlanActiveMark } from "@/components/plan/ActivePlanMarker";
import { useMemberPlanForShare, useMemberPlanReach } from "@/components/plan/useMemberPlanForShare";
import { AccountTools } from "@/components/plan/useGuestPlans";
import { parsePlanCapabilitySnapshot, planCapabilityEvent, readPlanCapabilitySnapshot } from "@/lib/planSessionCapability";

const NightCrawlMode = dynamic(() => import("@/components/plan/NightCrawlMode"));

export default function PlanMemberNight({ planId, title, completed }: { planId: string; title: string; completed: boolean }) {
  const { user, accountRevision } = useAuth();
  const event = planCapabilityEvent(planId);
  const snapshot = useSyncExternalStore(
    onChange => { window.addEventListener(event, onChange); return () => window.removeEventListener(event, onChange); },
    () => readPlanCapabilitySnapshot(planId), () => "|0|",
  );
  const { token } = parsePlanCapabilitySnapshot(snapshot);
  const { reach } = useMemberPlanReach();
  const state = useMemberPlanForShare(planId, token, `${user?.id ?? "guest"}:${accountRevision ?? 0}`);
  const initialState = useMemo(() => state
    ? { plan: state.plan, context: state.context, actions: state.actions, ending: state.ending }
    : { plan: { id: planId, title, startTime: "", createdAt: "" }, context: null, actions: [], ending: null }, [state, planId, title]);
  return <>
    <PlanAccountClaim id={planId} />
    {state ? <PlanActiveMark id={planId} startTime={state.plan.startTime} /> : null}
    {/* Check-ins on the night need an account, so a seat with no account keeps the Plan page. */}
    {!completed && reach !== "gone" ? <AccountTools planId={planId}><NightCrawlMode planId={planId} initialState={initialState} savedStops={state?.stops} /></AccountTools> : null}
  </>;
}
