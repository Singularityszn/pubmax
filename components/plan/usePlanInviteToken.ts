"use client";

import { useEffect, useState } from "react";

import { subscribeToAuthFragmentRestored } from "@/lib/authRedirect";
import { isClassicPlanInviteToken, ONE_USE_PLAN_INVITE_TOKEN_PATTERN } from "@/lib/planCrewInviteUrl";
import { heldPlanInviteJoin } from "@/lib/planInviteJoinHold";
import { safeSessionStorage } from "@/lib/safeStorage";

/** The hash carries an invite shaped like neither kind (battle test L02). */
export function planInviteIsMalformed(token: string | null): boolean {
  if (token === null) return false;
  if (ONE_USE_PLAN_INVITE_TOKEN_PATTERN.test(token.trim())) return false;
  return !isClassicPlanInviteToken(token);
}

/**
 * The invite this visitor arrived with: #invite= in the address, or the one
 * held across sign-in. It follows hashchange and an auth-fragment restore.
 * replaceState fires neither, so a caller that clears the hash sets null.
 */
export function usePlanInviteToken(planId: string, userId: string | null) {
  const [token, setToken] = useState<string | null>(null);
  const [restoredHashVersion, setRestoredHashVersion] = useState(0);

  useEffect(() => subscribeToAuthFragmentRestored(() => {
    setRestoredHashVersion((version) => version + 1);
  }), []);

  useEffect(() => {
    const sync = () => setToken(
      new URLSearchParams(window.location.hash.replace(/^#/, "")).get("invite")
        ?? heldPlanInviteJoin(safeSessionStorage(), planId, userId, Date.now()),
    );
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, [planId, restoredHashVersion, userId]);

  return [token, setToken] as const;
}
