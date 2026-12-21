"use client";

import { useLayoutEffect } from "react";

import type { ProviderAuthState } from "@/lib/authProviderRevision";
import { DEVICE_ACCOUNT_OWNER_KEY, deviceAccountOwner, dropPlanOfDepartedGuest, markGuestTab } from "@/lib/deviceAccountIdentity";
import { afterGuestPlanCheck } from "@/lib/guestPlanCheck";
import { refreshGuestPlanForLink } from "@/lib/planSignIn";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";

/** Keeps a guest's work in this tab from an account that signs in somewhere else on the device. */
export function useGuestTab(state: ProviderAuthState): void {
  useLayoutEffect(() => {
    const drop = (atLoad = false) => {
      const owner = deviceAccountOwner(safeLocalStorage());
      // At load nothing has read the drafts yet, so there is no open form to reset.
      let openPage = !atLoad;
      if (owner) afterGuestPlanCheck(owner, () => dropPlanOfDepartedGuest(safeLocalStorage(), safeSessionStorage(), openPage));
      openPage = true;
    };
    drop(true);
    const onStorage = (event: StorageEvent) => { if (event.key === DEVICE_ACCOUNT_OWNER_KEY) drop(); };
    const onShow = (event: PageTransitionEvent) => { if (event.persisted) drop(); };
    // A guest who asked for an emailed link leaves this tab to open it.
    const followPlan = () => refreshGuestPlanForLink(safeLocalStorage(), safeSessionStorage());
    followPlan();
    window.addEventListener("blur", followPlan);
    document.addEventListener("visibilitychange", followPlan);
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener("blur", followPlan);
      document.removeEventListener("visibilitychange", followPlan);
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onShow);
    };
  }, []);
  useLayoutEffect(() => {
    if (state === "signed-out" || state === "unavailable") markGuestTab(safeLocalStorage(), safeSessionStorage());
  }, [state]);
}
