"use client";

import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";

import { usePlanAccountGeneration } from "@/components/auth/useLiveAccountGeneration";
import { dropPlanRequestFromAddress } from "@/components/plan/PlanOwnerHoldChoice";
import { deviceAccountOwner, forgetGuestPlanWasCleared, guestPlanWasCleared, subscribeDeviceAccountSession } from "@/lib/deviceAccountIdentity";
import { readGuestPlanCheck, subscribeGuestPlanCheck } from "@/lib/guestPlanCheck";
import { readComposerAcceptanceRecords } from "@/lib/planComposerHandoff";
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
  // True for the rest of this visit once a guest's Plan went when an account signed in.
  const cleared = useSyncExternalStore(subscribeDeviceAccountSession, guestPlanWasCleared, no);
  const [planCleared, setPlanCleared] = useState(false);
  if (cleared && !planCleared) setPlanCleared(true);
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
 * that still waits for its owner, was only read. The question about a new request names one pub, which is not the Plan.
 */
export function useShownPlan(records: ReturnType<typeof usePlanRecords>, shown: boolean) {
  useLayoutEffect(() => {
    if (records && shown) showTabPlan(safeLocalStorage(), safeSessionStorage(), records.local);
  }, [records, shown]);
}
