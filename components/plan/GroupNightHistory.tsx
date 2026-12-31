"use client";

import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { useAuth } from "@/components/auth/authContext";
import { Button } from "@/components/ui/button";
import { usePlanChatSent } from "@/components/plan/PlanChatSend";
import { groupHistoryAllowed as allowed, verifiedNight } from "./verifiedNight";
import { subscribeAnalyticsConsent } from "@/lib/analytics";
import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import { groupNightTotals } from "@/lib/groupOuting";
import { planChatHref, recentChatPlans } from "@/lib/planChatSent";
import { safeLocalStorage } from "@/lib/safeStorage";

const unknown = "Couldn’t count this group’s nights.";

export default function GroupNightHistory({ planId }: { planId: string }) {
  const { user, handle, identityResolved, identityUnavailable, accountRevision } = useAuth();
  const groupId = usePlanChatSent(planId);
  const consent = useSyncExternalStore(subscribeAnalyticsConsent, allowed, () => false);
  if (!user || !handle || !identityResolved || identityUnavailable || !groupId) return null;
  return (
    <details className="invite__more">
      <summary>Plan with this group</summary>
      <Link<string> prefetch={false} href={planChatHref(groupId, planId)}>Open the chat</Link>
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
        const night = await verifiedNight(id, groupId, handle, signal, "this-device");
        if (!night) return setLine(unknown);
        nights.push(night);
      }
      const totals = groupNightTotals(nights, groupId);
      if (!signal.aborted && allowed()) setLine(totals
        ? `Nights finished: ${totals.dates}. Weeks in a row: ${totals.consecutive}.` : unknown);
    } catch {
      if (!signal.aborted) setLine(unknown);
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }
  return <>
    <p>Counts finished nights from the last eight plans sent to this chat on this device.</p>
    <Button variant="secondary" disabled={busy} onClick={() => void count()}>{busy ? "Checking…" : "Count nights"}</Button>
    {line && <p role="status">{line}</p>}
  </>;
}
