"use client";

import { useLayoutEffect } from "react";

import { useGuestTab } from "@/components/auth/useGuestTab";
import { hasStoredBrowserSession } from "@/lib/authClient";
import type { ProviderAuthState } from "@/lib/authProviderRevision";
import { setAsideDeviceOwnerPlan } from "@/lib/deviceAccountIdentity";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";

/**
 * Sets the device owner's Plan aside before anyone else can read it. No answer
 * and no stored session is not proof that the owner is here: a slow or failed
 * session check must not show their Plan. A stored session waits for its answer.
 */
export function useOwnerPlanHold(state: ProviderAuthState): void {
  useGuestTab(state);
  useLayoutEffect(() => {
    const local = safeLocalStorage();
    if (state !== "signed-out" && (state !== "unresolved" || hasStoredBrowserSession(local))) return;
    setAsideDeviceOwnerPlan(local, safeSessionStorage());
  }, [state]);
}
