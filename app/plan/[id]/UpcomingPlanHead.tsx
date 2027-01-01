"use client";

import Link from "next/link";
import { useCallback, useEffect, useSyncExternalStore } from "react";

import { useAuth } from "@/components/auth/authContext";
import MapDoorLink from "@/components/nav/MapDoorLink";
import Screen from "@/components/ui/screen";
import { subscribeProviderIdentityRevision } from "@/lib/authProviderRevision";
import { parsePlanCapabilitySnapshot, planCapabilityEvent, planHasNoSeat, readPlanCapabilitySnapshot, restorePlanCapability } from "@/lib/planSessionCapability";

/** A guest sees the preview and its join form. Members get their own actions. */
export default function UpcomingPlanHead({ planId, title, stopCount, closed }: {
  planId: string;
  title: string;
  stopCount: number;
  closed: boolean;
}) {
  const { user, identityResolved } = useAuth();
  const userId = user?.id ?? null;
  const subscribe = useCallback((onChange: () => void) => {
    const event = planCapabilityEvent(planId);
    window.addEventListener(event, onChange);
    const unsubscribe = subscribeProviderIdentityRevision(onChange);
    return () => { window.removeEventListener(event, onChange); unsubscribe(); };
  }, [planId]);
  const { token } = parsePlanCapabilitySnapshot(useSyncExternalStore(subscribe, () => readPlanCapabilitySnapshot(planId), () => "|0|"));

  useEffect(() => {
    if (token || closed || !identityResolved) return;
    let active = true;
    // The first call can join a read that began before the account was known.
    // That read may end with no answer, so it is asked once more.
    restorePlanCapability(planId)
      .then((seat) => (active && !seat && !planHasNoSeat(planId) ? restorePlanCapability(planId) : seat))
      .catch(() => undefined);
    return () => { active = false; };
  }, [closed, identityResolved, planId, token, userId]);

  if (!token && !closed) return null;
  return (
    <Screen
      as="section"
      className="planDetailScreen"
      title={title}
      titleId="plan-title"
      lede={`${stopCount} ${stopCount === 1 ? "pub" : "pubs"} on the plan.`}
      primary={closed ? <Link prefetch={false} href="/plan">Plan a night</Link> : <a href="#share">Invite friends</a>}
      secondary={closed ? <MapDoorLink>Open the map</MapDoorLink> : <Link prefetch={false} href="/plan">Make another plan</Link>}
    />
  );
}
