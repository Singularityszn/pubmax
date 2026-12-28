"use client";

import { useState, useSyncExternalStore } from "react";

import { useAuth } from "@/components/auth/authContext";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { planAccountGate } from "@/lib/planAccountGate";
import { hasPendingPlanInviteRsvp, peekPendingPlanInviteRsvp } from "@/lib/planInviteRsvpReturn";
import { parsePlanCapabilitySnapshot, planCapabilityEvent, readPlanCapabilitySnapshot } from "@/lib/planSessionCapability";
import { safeLocalStorage } from "@/lib/safeStorage";

// A reply goes out under the handle the server read for this account, so the
// device's stored handle never stands in for it here.
export function useInviteAccount() {
  const { user, handle, identityResolved, identityUnavailable } = useAuth();
  const session = useViewerSession();
  const account = planAccountGate({
    signedIn: session.signedIn,
    signedOut: session.signedOut,
    identityResolved,
    identityUnavailable,
    handle,
    userId: user?.id ?? null,
    deviceOwner: null,
    deviceHandle: "",
  });
  return { user, handle, account, accountReady: account === "planner" };
}

export function usePlanCapability(planId: string) {
  const tokenEvent = planCapabilityEvent(planId);
  const capabilitySnapshot = useSyncExternalStore(
    (onChange) => {
      window.addEventListener(tokenEvent, onChange);
      return () => window.removeEventListener(tokenEvent, onChange);
    },
    () => readPlanCapabilitySnapshot(planId),
    () => "|0|",
  );
  const { token: memberToken, role } = parsePlanCapabilitySnapshot(capabilitySnapshot);
  return { memberToken, role, isHost: Boolean(memberToken && role === "host") };
}

// The reply this device tapped before sign-in, read back from the address.
export function useInviteReplay(token: string, accountReady: boolean, startTime?: string) {
  const inviteSearch = useSyncExternalStore(
    () => () => {},
    () => window.location.search,
    () => "",
  );
  const replayTapped = accountReady && hasPendingPlanInviteRsvp(inviteSearch)
    ? peekPendingPlanInviteRsvp(inviteSearch, token, safeLocalStorage(), Date.now(), startTime)
    : null;
  const replayMissing = accountReady && hasPendingPlanInviteRsvp(inviteSearch) && !replayTapped;
  const [missingReplayNotice, setMissingReplayNotice] = useState(false);
  if (replayMissing && !missingReplayNotice) setMissingReplayNotice(true);
  return { replayTapped, replayMissing, missingReplayNotice, setMissingReplayNotice };
}
