"use client";

import { useSyncExternalStore } from "react";
import { useAuth } from "@/components/auth/authContext";
import {
  deviceAccountOwner, readDeviceAccountSessionRevision, subscribeDeviceAccountSession, subscribeDeviceIdentity,
} from "@/lib/deviceAccountIdentity";
import { safeLocalStorage } from "@/lib/safeStorage";

function readOwner() {
  return deviceAccountOwner(safeLocalStorage());
}

export function useSavedChoiceOwner() {
  const auth = useAuth();
  const deviceOwner = useSyncExternalStore(subscribeDeviceIdentity, readOwner, () => null);
  const revision = useSyncExternalStore(subscribeDeviceAccountSession, readDeviceAccountSessionRevision, () => 0);
  const userId = auth.user?.id ?? auth.session?.user.id ?? null;
  const consistent = !auth.user || !auth.session || auth.user.id === auth.session.user.id;
  const owner = auth.providerAuthState === "authenticated" && auth.identityResolved && userId
    && auth.getCurrentUserId() === userId && consistent && (!deviceOwner || deviceOwner === userId)
    ? userId : null;
  return {
    owner,
    deviceOwner,
    signedOut: auth.providerAuthState === "signed-out",
    accountRevision: auth.accountRevision,
    revision,
    isCurrent: () => auth.getCurrentUserId() === userId && readOwner() === deviceOwner
      && readDeviceAccountSessionRevision() === revision,
  };
}
