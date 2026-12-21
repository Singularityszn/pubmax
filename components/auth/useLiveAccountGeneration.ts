"use client";

// Storage clearing cannot remove private inputs already held in React state.
// Keying the form on this count discards that copy when its account departs.
// The departure and retention contract lives in
// docs/rules/lib-identity-accounts-and-sessions.md.

import { useState, useSyncExternalStore } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { useViewerSession } from "@/components/auth/useViewerSession";
import { liveAccountDeparted, readStrangerArrivals, subscribeDeviceAccountSession } from "@/lib/deviceAccountIdentity";

type LiveAccountBoundary = Readonly<{ accountId: string | null; generation: number }>;

const noArrivals = () => 0;

/**
 * Changes when the live account leaves for another account or for nobody, and when
 * an account arrives that did not make what the guest has open.
 */
export function useLiveAccountGeneration(retainedAccountId?: string | null): number {
  const liveAccountId = useAuth().user?.id;
  // A retained account stands in only until the session answers. A provider
  // sign-out keeps the device stamp for recovery, so "nobody" must still count.
  const { signedOut } = useViewerSession();
  const accountId = liveAccountId ?? (signedOut ? null : retainedAccountId ?? null);
  const [boundary, setBoundary] = useState<LiveAccountBoundary>({ accountId, generation: 0 });
  const arrivals = useSyncExternalStore(subscribeDeviceAccountSession, readStrangerArrivals, noArrivals);
  const [arrivalsBefore] = useState(readStrangerArrivals);
  const strangers = Math.max(0, arrivals - arrivalsBefore);
  if (boundary.accountId === accountId) return boundary.generation + strangers;
  // Adjusting state during render: React re-runs this render with the new
  // boundary before any child commits, so no child renders the old account.
  const generation = liveAccountDeparted(boundary.accountId, accountId)
    ? boundary.generation + 1
    : boundary.generation;
  setBoundary({ accountId, generation });
  return generation + strangers;
}
