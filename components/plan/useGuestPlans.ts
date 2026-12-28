"use client";

import { useSyncExternalStore } from "react";

import { useViewerSession } from "@/components/auth/useViewerSession";
import { type KeptGuestPlan, parseGuestPlans, readGuestPlansSnapshot, subscribeGuestPlans } from "@/lib/guestPlanDevice";

/** The Plans this browser saved with no account that no account has taken. Empty on the server. */
export function useGuestPlans(): KeptGuestPlan[] {
  return parseGuestPlans(useSyncExternalStore(subscribeGuestPlans, readGuestPlansSnapshot, () => ""));
}

/**
 * Whether a seat this viewer holds on the Plan has no account behind it: nobody
 * is signed in, or this browser saved the Plan and no account has taken it. The
 * server lets that seat read the Plan, change it and share it, and nothing more.
 */
export function useAccountlessSeat(planId: string): boolean {
  const { signedOut } = useViewerSession();
  const kept = useGuestPlans().some((plan) => plan.id === planId);
  return signedOut || kept;
}
