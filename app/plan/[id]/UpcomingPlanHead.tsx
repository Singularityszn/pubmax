"use client";

import Link from "next/link";
import { useEffect, useState, useSyncExternalStore } from "react";

import { useAuth } from "@/components/auth/authContext";
import { showPlanCrew } from "@/components/plan/InvitePrivacyPreview";
import Screen from "@/components/ui/screen";
import { heldPlanInviteJoin } from "@/lib/planInviteJoinHold";
import { parsePlanCapabilitySnapshot, planCapabilityEvent, readPlanCapabilitySnapshot, restorePlanCapability } from "@/lib/planSessionCapability";
import { safeSessionStorage } from "@/lib/safeStorage";

type Outsider = { planId: string; invited: boolean };

/**
 * The head while the night is ahead. The crew's own card replaces it, so once
 * the seat check finds no seat it speaks to a person outside the crew. A check
 * that failed is no answer, and the head stays as it was painted.
 */
export default function UpcomingPlanHead({ planId, title, stopCount, hostName }: {
  planId: string;
  title: string;
  stopCount: number;
  hostName: string;
}) {
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [checked, setChecked] = useState<Outsider | null>(null);
  const event = planCapabilityEvent(planId);
  const { token } = parsePlanCapabilitySnapshot(useSyncExternalStore(
    (onChange) => { window.addEventListener(event, onChange); return () => window.removeEventListener(event, onChange); },
    () => readPlanCapabilitySnapshot(planId),
    () => "|0|",
  ));

  useEffect(() => {
    if (token) return;
    let active = true;
    restorePlanCapability(planId).then(() => {
      if (!active) return;
      const linked = new URLSearchParams(window.location.hash.slice(1)).has("invite");
      setChecked({ planId, invited: linked || Boolean(heldPlanInviteJoin(safeSessionStorage(), planId, userId, Date.now())) });
    }, () => undefined);
    return () => { active = false; };
  }, [planId, token, userId]);

  const outsider = !token && checked?.planId === planId ? checked : null;
  const pubs = `${stopCount} ${stopCount === 1 ? "pub" : "pubs"}`;
  return (
    <Screen
      as="section"
      className="planDetailScreen"
      kicker="The plan"
      title={title}
      titleId="plan-title"
      lede={!outsider ? `${pubs} and one link.`
        : outsider.invited ? `${pubs}. Join the crew to see them.`
          : `${pubs}. Ask ${hostName === "Your host" ? "your host" : hostName} for the invite link to join.`}
      primary={!outsider ? <a href="#share">Send to the crew</a>
        : outsider.invited ? <a href="#plan-crew-title" onClick={showPlanCrew}>Join the crew</a>
          : <Link prefetch={false} href="/plan">Plan your own night</Link>}
      secondary={outsider && !outsider.invited
        ? <Link prefetch={false} href="/map">Open the map</Link>
        : <Link prefetch={false} href="/plan">Make another plan</Link>}
    />
  );
}
