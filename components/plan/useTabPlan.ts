"use client";

import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";

import { usePlanAccountGeneration } from "@/components/auth/useLiveAccountGeneration";
import { dropPlanRequestFromAddress } from "@/components/plan/PlanOwnerHoldChoice";
import { deviceAccountOwner, forgetGuestPlanWasCleared, guestPlanWasCleared, subscribeDeviceAccountSession } from "@/lib/deviceAccountIdentity";
import { readGuestPlanCheck, subscribeGuestPlanCheck } from "@/lib/guestPlanCheck";
import { readComposerAcceptanceRecords } from "@/lib/planComposerHandoff";
import { showTabPlan } from "@/lib/planSignIn";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";

const no = () => false;

/** Whose Plan this page may show, as accounts come and go while it is open. */
export function useTabPlanAccount() {
  const accountGeneration = usePlanAccountGeneration(deviceAccountOwner(safeLocalStorage()));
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

/** The saved Plan, read again at each `revision`. What the page shows of it is the only thing a sign-in here may take. */
export function useShownPlanRecords(ready: boolean, shown: boolean, revision: string) {
  // The revision stands for changes that only storage knows.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const records = useMemo(() => ready ? readComposerAcceptanceRecords() : null, [ready, shown, revision]);
  useLayoutEffect(() => {
    if (records && shown) showTabPlan(safeLocalStorage(), safeSessionStorage(), records.local);
  }, [records, shown]);
  return records;
}
