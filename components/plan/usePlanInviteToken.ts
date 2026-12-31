"use client";

import { useEffect, useState } from "react";

import { subscribeToAuthFragmentRestored } from "@/lib/authRedirect";
import { isClassicPlanInviteToken, ONE_USE_PLAN_INVITE_TOKEN_PATTERN } from "@/lib/planCrewInviteUrl";
import { heldPlanInviteJoin, releasePlanInviteJoin } from "@/lib/planInviteJoinHold";
import { safeSessionStorage } from "@/lib/safeStorage";

const INVITE_DROPPED = "pubmax-plan-invite-dropped";

function addressInvite(): string | null {
  return new URLSearchParams(window.location.hash.replace(/^#/, "")).get("invite");
}

/**
 * Forget this Plan's invite in the address, on the device and in every reader of usePlanInviteToken.
 * With `refused`, a newer invite in the address stays, and the answer is false.
 */
export function dropPlanInvite(planId: string, refused?: string): boolean {
  const current = addressInvite();
  if (refused && current !== null && current !== refused) return false;
  window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  releasePlanInviteJoin(safeSessionStorage(), planId);
  window.dispatchEvent(new Event(INVITE_DROPPED));
  return true;
}

/** The hash carries an invite shaped like neither kind (battle test L02). */
export function planInviteIsMalformed(token: string | null): boolean {
  if (token === null) return false;
  if (ONE_USE_PLAN_INVITE_TOKEN_PATTERN.test(token.trim())) return false;
  return !isClassicPlanInviteToken(token);
}

/**
 * The invite this visitor arrived with: #invite= in the address, or the one
 * held across sign-in. It follows hashchange and an auth-fragment restore.
 * replaceState fires neither, so a caller clears the invite with dropPlanInvite.
 */
export function usePlanInviteToken(planId: string, userId: string | null) {
  const [token, setToken] = useState<string | null>(null);
  const [restoredHashVersion, setRestoredHashVersion] = useState(0);

  useEffect(() => subscribeToAuthFragmentRestored(() => {
    setRestoredHashVersion((version) => version + 1);
  }), []);

  useEffect(() => {
    const sync = () => setToken(
      addressInvite()
        ?? heldPlanInviteJoin(safeSessionStorage(), planId, userId, Date.now()),
    );
    sync();
    window.addEventListener("hashchange", sync);
    window.addEventListener(INVITE_DROPPED, sync);
    return () => {
      window.removeEventListener("hashchange", sync);
      window.removeEventListener(INVITE_DROPPED, sync);
    };
  }, [planId, restoredHashVersion, userId]);

  return token;
}
