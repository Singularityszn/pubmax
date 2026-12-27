"use client";

import { useLayoutEffect } from "react";

import { hasStoredBrowserSession, storedBrowserSessionUser } from "@/lib/authClient";
import type { ProviderAuthState } from "@/lib/authProviderRevision";
import { arrivedDeviceOwner, DEVICE_ACCOUNT_OWNER_KEY, dropPlanOfDepartedGuest, markGuestTab } from "@/lib/deviceAccountIdentity";
import { afterGuestPlanCheck } from "@/lib/guestPlanCheck";
import { forgetAttemptAddress, forgetExpiredLinkSignIn } from "@/lib/guestPlanProof";
import { dropEndedPlanCopies, dropPlanCopiesOfOthers } from "@/lib/planDeviceCopy";
import { dropExpiredLinkPlan } from "@/lib/planSignIn";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";

/** A page can close before a sign-in has cleared the device, so the stored session counts too. */
function dropStalePlanCopies(): void {
  const local = safeLocalStorage();
  const signedIn = storedBrowserSessionUser(local);
  if (signedIn) dropPlanCopiesOfOthers(local, signedIn);
  dropEndedPlanCopies(local);
}

/** Keeps a guest's work in this tab from an account that signs in somewhere else on the device. */
export function useGuestTab(state: ProviderAuthState): void {
  useLayoutEffect(() => {
    const drop = (atLoad = false) => {
      const storedUser = storedBrowserSessionUser(safeLocalStorage());
      const owner = arrivedDeviceOwner(safeLocalStorage(), safeSessionStorage(), storedUser);
      // At load nothing has read the drafts yet, so there is no open form to reset.
      let openPage = !atLoad;
      const act = () => dropPlanOfDepartedGuest(safeLocalStorage(), safeSessionStorage(), openPage, storedUser);
      if (owner) afterGuestPlanCheck(owner, act);
      else act();
      openPage = true;
    };
    drop(true);
    dropStalePlanCopies();
    dropExpiredLinkPlan(safeLocalStorage());
    forgetAttemptAddress(safeLocalStorage());
    forgetExpiredLinkSignIn(safeLocalStorage());
    const onStorage = (event: StorageEvent) => { if (event.key === DEVICE_ACCOUNT_OWNER_KEY) drop(); };
    const onShow = (event: PageTransitionEvent) => { if (event.persisted) drop(); };
    const onVisible = () => { if (document.visibilityState === "visible") dropStalePlanCopies(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onShow);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onShow);
    };
  }, []);
  useLayoutEffect(() => {
    const local = safeLocalStorage();
    if (state === "signed-out" || state === "unavailable") markGuestTab(local, safeSessionStorage(), state === "signed-out");
    // The server can end a session without a sign-out here. "unavailable" is a check that failed, and it ends nothing.
    // A stored session is another tab's sign-in that this tab has not read yet.
    if (state === "signed-out" && !hasStoredBrowserSession(local)) dropPlanCopiesOfOthers(local, null);
  }, [state]);
}
