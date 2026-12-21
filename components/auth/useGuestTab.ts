"use client";

import { useLayoutEffect } from "react";

import type { ProviderAuthState } from "@/lib/authProviderRevision";
import { DEVICE_ACCOUNT_OWNER_KEY, dropPlanOfDepartedGuest, markGuestTab } from "@/lib/deviceAccountIdentity";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";

/** Keeps a guest's work in this tab from an account that signs in somewhere else on the device. */
export function useGuestTab(state: ProviderAuthState): void {
  useLayoutEffect(() => {
    // Nothing has read the drafts yet, so there is no open form to reset.
    dropPlanOfDepartedGuest(safeLocalStorage(), safeSessionStorage(), false);
    const drop = () => dropPlanOfDepartedGuest(safeLocalStorage(), safeSessionStorage(), true);
    const onStorage = (event: StorageEvent) => { if (event.key === DEVICE_ACCOUNT_OWNER_KEY) drop(); };
    const onShow = (event: PageTransitionEvent) => { if (event.persisted) drop(); };
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onShow);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onShow);
    };
  }, []);
  useLayoutEffect(() => {
    if (state === "signed-out" || state === "unavailable") markGuestTab(safeLocalStorage(), safeSessionStorage());
  }, [state]);
}
