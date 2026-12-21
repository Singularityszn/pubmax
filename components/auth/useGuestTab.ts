"use client";

import { useLayoutEffect } from "react";

import type { ProviderAuthState } from "@/lib/authProviderRevision";
import { DEVICE_ACCOUNT_OWNER_KEY, deviceAccountOwner, dropPlanOfDepartedGuest, markGuestTab } from "@/lib/deviceAccountIdentity";
import { afterGuestPlanCheck } from "@/lib/guestPlanCheck";
import { dropEndedPlanCopies } from "@/lib/planDeviceCopy";
import { dropExpiredLinkPlan } from "@/lib/planSignIn";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";

/** Keeps a guest's work in this tab from an account that signs in somewhere else on the device. */
export function useGuestTab(state: ProviderAuthState): void {
  useLayoutEffect(() => {
    const drop = (atLoad = false) => {
      const owner = deviceAccountOwner(safeLocalStorage());
      // At load nothing has read the drafts yet, so there is no open form to reset.
      let openPage = !atLoad;
      const act = () => dropPlanOfDepartedGuest(safeLocalStorage(), safeSessionStorage(), openPage);
      if (owner) afterGuestPlanCheck(owner, act);
      else act();
      openPage = true;
    };
    drop(true);
    dropEndedPlanCopies(safeLocalStorage());
    dropExpiredLinkPlan(safeLocalStorage());
    const onStorage = (event: StorageEvent) => { if (event.key === DEVICE_ACCOUNT_OWNER_KEY) drop(); };
    const onShow = (event: PageTransitionEvent) => { if (event.persisted) drop(); };
    const onVisible = () => { if (document.visibilityState === "visible") dropEndedPlanCopies(safeLocalStorage()); };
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
    if (state === "signed-out" || state === "unavailable") markGuestTab(safeLocalStorage(), safeSessionStorage());
  }, [state]);
}
