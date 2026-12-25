"use client";

import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";

import { useAuth } from "@/components/auth/AuthProvider";
import { usePlanAccountGeneration } from "@/components/auth/useLiveAccountGeneration";
import { dropPlanRequestFromAddress } from "@/components/plan/PlanOwnerHoldChoice";
import { deviceAccountOwner, forgetGuestPlanWasCleared, guestPlanClearedFor, noteOpenPlan, subscribeDeviceAccountSession } from "@/lib/deviceAccountIdentity";
import { readGuestPlanCheck, subscribeGuestPlanCheck } from "@/lib/guestPlanCheck";
import { readComposerAcceptanceRecords, type ComposerRequestOwner } from "@/lib/planComposerHandoff";
import { ownerIsAway } from "@/lib/planOwnerHold";
import { showTabPlan } from "@/lib/planSignIn";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";

const no = () => false;

/** Whose Plan this page may show, as accounts come and go while it is open. */
export function useTabPlanAccount() {
  const owner = deviceAccountOwner(safeLocalStorage());
  // The Plan here is a visitor's while the owner is away, so the owner's name never stands in for the visitor.
  const accountGeneration = usePlanAccountGeneration(owner && ownerIsAway(safeLocalStorage(), owner) ? null : owner);
  useLayoutEffect(() => {
    if (accountGeneration > 0) dropPlanRequestFromAddress();
  }, [accountGeneration]);
  // An account has arrived, and this tab waits for the proof that the guest is that person.
  const planChecking = useSyncExternalStore(subscribeGuestPlanCheck, readGuestPlanCheck, no);
  // Until the session says who is here, a notice in this tab can be for somebody who has left.
  const viewer = useAuth().user?.id ?? null;
  const notice = useSyncExternalStore(subscribeDeviceAccountSession, guestPlanClearedFor, () => null);
  // It stays for the rest of this visit, while that account is here.
  const [told, setTold] = useState<string | null>(null);
  if (viewer !== null && notice === viewer && told !== viewer) setTold(viewer);
  const planCleared = viewer !== null && told === viewer;
  useEffect(() => noteOpenPlan(safeSessionStorage()), []);
  useEffect(() => { if (planCleared) forgetGuestPlanWasCleared(); }, [planCleared]);
  return { accountGeneration, planChecking, planCleared };
}

/** The saved Plan, read again at each `revision`, which stands for changes that only storage knows. */
export function usePlanRecords(ready: boolean, revision: string) {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => ready ? readComposerAcceptanceRecords() : null, [ready, revision]);
}

/**
 * What the page shows of the saved Plan is the only thing a sign-in here may take. A Plan for another city, or one
 * that still waits for its owner, was only read. So was a route on the device that a request in this tab stands in
 * front of. The question about a new request names one pub, which is not the Plan.
 */
export function useShownPlan(records: Pick<ComposerRequestOwner, "local" | "unseen"> | null, shown: boolean) {
  useLayoutEffect(() => {
    if (records && shown) showTabPlan(safeLocalStorage(), safeSessionStorage(), records.local, false, records.unseen);
  }, [records, shown]);
}
