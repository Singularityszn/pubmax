"use client";

import { useSyncExternalStore } from "react";

import { usePlanInviteReplies } from "@/components/plan/usePlanInviteReplies";
import { parsePlanInviteTokenSnapshot, planInviteTokenEvent, readPlanInviteTokenSnapshot } from "@/lib/planInviteTokenClient";

/** The Maybe replies, for the host. Only a Going reply takes a seat, so the crew list never holds them. */
export default function PlanMaybeReplies({ planId, isHost }: { planId: string; isHost: boolean }) {
  const event = planInviteTokenEvent(planId);
  const { token } = parsePlanInviteTokenSnapshot(useSyncExternalStore(
    (onChange) => {
      window.addEventListener(event, onChange);
      return () => window.removeEventListener(event, onChange);
    },
    () => readPlanInviteTokenSnapshot(planId),
    () => "unknown|",
  ));
  return isHost && token ? <MaybeRows key={token} inviteToken={token} /> : null;
}

function MaybeRows({ inviteToken }: { inviteToken: string }) {
  const replies = usePlanInviteReplies(inviteToken);
  return replies?.guests.filter((guest) => guest.status === "maybe").map((guest) => (
    <li key={guest.id}>
      <span>{guest.displayName}</span>
      <small>Maybe</small>
    </li>
  ));
}
