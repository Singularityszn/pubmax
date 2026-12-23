"use client";

import Link from "next/link";
import { useCallback, useEffect, useSyncExternalStore } from "react";

import { useAuth } from "@/components/auth/authContext";
import MapDoorLink from "@/components/nav/MapDoorLink";
import { showPlanCrew } from "@/components/plan/InvitePrivacyPreview";
import { planInviteIsMalformed, usePlanInviteToken } from "@/components/plan/usePlanInviteToken";
import Screen from "@/components/ui/screen";
import { subscribeProviderIdentityRevision } from "@/lib/authProviderRevision";
import { parsePlanCapabilitySnapshot, planCapabilityEvent, planHasNoSeat, readPlanCapabilitySnapshot, restorePlanCapability } from "@/lib/planSessionCapability";

/**
 * The head while the night is ahead. The crew's own card replaces it. It is
 * painted before the page knows who is reading, so it starts with words that
 * are true for everyone, and only the server's own "no seat" makes it speak to
 * a person outside the crew. A closed plan takes no one in, so it never does.
 */
export default function UpcomingPlanHead({ planId, title, stopCount, hostName, closed }: {
  planId: string;
  title: string;
  stopCount: number;
  hostName: string;
  closed: boolean;
}) {
  const { user, identityResolved } = useAuth();
  const userId = user?.id ?? null;
  const [invite] = usePlanInviteToken(planId, userId);
  const subscribe = useCallback((onChange: () => void) => {
    const event = planCapabilityEvent(planId);
    window.addEventListener(event, onChange);
    const unsubscribe = subscribeProviderIdentityRevision(onChange);
    return () => { window.removeEventListener(event, onChange); unsubscribe(); };
  }, [planId]);
  const { token } = parsePlanCapabilitySnapshot(useSyncExternalStore(subscribe, () => readPlanCapabilitySnapshot(planId), () => "|0|"));
  const noSeat = useSyncExternalStore(subscribe, () => planHasNoSeat(planId), () => false);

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

  const reader = closed ? "anyone"
    : token ? "crew"
      : !noSeat ? "anyone"
        : invite !== null && !planInviteIsMalformed(invite) ? "invited" : "outsider";
  const pubs = `${stopCount} ${stopCount === 1 ? "pub" : "pubs"}`;
  const own = reader === "anyone" || reader === "outsider";
  return (
    <Screen
      as="section"
      className="planDetailScreen"
      kicker="The plan"
      title={title}
      titleId="plan-title"
      lede={reader === "crew" ? `${pubs} and one link.`
        : reader === "invited" ? `${pubs}. Join the crew to see them.`
          : reader === "outsider" ? `${pubs}. Ask ${hostName === "Your host" ? "your host" : hostName} for the invite link to join.`
            : `${pubs} on the plan.`}
      primary={reader === "crew" ? <a href="#share">Send to the crew</a>
        : reader === "invited" ? <a href="#plan-crew-title" onClick={showPlanCrew}>Join the crew</a>
          : <Link prefetch={false} href="/plan">Plan your own night</Link>}
      secondary={own
        ? <MapDoorLink>Open the map</MapDoorLink>
        : <Link prefetch={false} href="/plan">Make another plan</Link>}
    />
  );
}
