"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useAuth } from "@/components/auth/authContext";
import { Button } from "@/components/ui/button";
import { readInvitationChats } from "@/components/plan/PlanInvitationChats";
import { usePlanChatSent } from "@/components/plan/PlanChatSend";
import { analyticsCollectionAllowed, analyticsConsentDecision, subscribeAnalyticsConsent } from "@/lib/analytics";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import { CREW_NIGHT_MIN_PARTICIPANTS } from "@/lib/crew";
import { groupNightTotals } from "@/lib/groupOuting";
import { planRouteReady, type PlanState, type PlanCompletionDTO } from "@/lib/plan";
import { planChatHref, recentChatPlans } from "@/lib/planChatSent";
import { fetchPlanSeat, parsePlanCapabilitySnapshot, readPlanCapabilitySnapshot } from "@/lib/planSessionCapability";
import { discardBody } from "@/lib/responseBody";
import { safeLocalStorage } from "@/lib/safeStorage";

const allowed = () => analyticsConsentDecision() === "granted" && analyticsCollectionAllowed();
const unknown = "We can’t verify repeat nights for this group.";

async function verifiedNight(id: string, groupId: string, handle: string, signal: AbortSignal) {
  const chats = await readInvitationChats(id, handle, signal);
  if (chats.length !== 1 || chats[0]?.id !== groupId) return null;
  const seat = parsePlanCapabilitySnapshot(readPlanCapabilitySnapshot(id)).token;
  const read = async (suffix: string) => {
    const response = await fetchPlanSeat(`/api/plans/${id}${suffix}`, { cache: "no-store", signal }, { seat });
    if (!response.ok) {
      discardBody(response);
      throw new Error("Plan unavailable");
    }
    return response.json();
  };
  const night: PlanState = await read("");
  if (night?.plan?.id !== id || !Array.isArray(night.crew) || !Array.isArray(night.stops)) return null;
  const { plan, crew, stops } = night;
  const accepted = planRouteReady(plan, stops.length);
  const committed = crew.length >= CREW_NIGHT_MIN_PARTICIPANTS;
  if (plan.status === "completed" && committed && !accepted) return null;
  const completion: PlanCompletionDTO | null = plan.status === "completed" ? (await read("/complete")).completion : null;
  if (plan.status === "completed" && (!completion?.qualifyingArrival || completion.planId !== id)) return null;
  return { id, groupId, accepted, committed, completed: !!completion, consented: allowed(), startedAt: Date.parse(plan.startTime) };
}

export default function GroupNightHistory({ planId }: { planId: string }) {
  const { user, handle, identityResolved, identityUnavailable, accountRevision } = useAuth();
  const groupId = usePlanChatSent(planId);
  const consent = useSyncExternalStore(subscribeAnalyticsConsent, allowed, () => false);
  if (!user || !handle || !identityResolved || identityUnavailable || !groupId) return null;
  return (
    <details className="invite__more">
      <summary>Plan with this group again</summary>
      <Link<string> prefetch={false} href={planChatHref(groupId, planId)}>Open the chat for shared pubs and polls</Link>
      {consent && <Count key={JSON.stringify([accountRevision, user.id, groupId, planId])}
        owner={user.id} handle={handle} groupId={groupId} planId={planId} />}
    </details>
  );
}

function Count({ owner, handle, planId, groupId }: { owner: string; handle: string; planId: string; groupId: string }) {
  const [line, setLine] = useState("");
  const [busy, setBusy] = useState(false);
  const session = useRef<AbortController | null>(null);
  useEffect(() => () => session.current?.abort(), []);
  async function count() {
    session.current = new AbortController();
    const signal = AbortSignal.any([readProviderAccountSignal(), session.current.signal]);
    setBusy(true);
    setLine("");
    try {
      const nights = [];
      for (const id of recentChatPlans(safeLocalStorage(), owner, groupId, planId)) {
        if (signal.aborted || !allowed()) return;
        const night = await verifiedNight(id, groupId, handle, signal);
        if (!night) return setLine(unknown);
        nights.push(night);
      }
      const totals = groupNightTotals(nights, groupId);
      if (!signal.aborted && allowed()) setLine(totals
        ? `Completed group dates: ${totals.dates}. Consecutive week pairs: ${totals.consecutive}.` : unknown);
    } catch {
      if (!signal.aborted) setLine(unknown);
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  return <>
    <p>Check up to eight Plans sent to this chat on this device. Only verified routes completed with a crew count.</p>
    <Button variant="secondary" disabled={busy} onClick={() => void count()}>{busy ? "Checking…" : "Count repeat nights"}</Button>
    {line && <p role="status">{line}</p>}
  </>;
}
