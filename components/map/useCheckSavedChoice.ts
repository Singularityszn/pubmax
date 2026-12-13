"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useAuth } from "@/components/auth/authContext";
import {
  deviceAccountOwner, readDeviceAccountSessionRevision, subscribeDeviceAccountSession, subscribeDeviceIdentity,
} from "@/lib/deviceAccountIdentity";
import { safeLocalStorage } from "@/lib/safeStorage";
import { readSavedNightProfile, useSavedNightProfile } from "@/lib/useSavedNightProfile";
import type { NightProfile } from "@/lib/nightProfile";

function readOwner() {
  return deviceAccountOwner(safeLocalStorage());
}

export function useSavedChoiceAccount() {
  const auth = useAuth();
  const deviceOwner = useSyncExternalStore(subscribeDeviceIdentity, readOwner, () => null);
  const revision = useSyncExternalStore(subscribeDeviceAccountSession, readDeviceAccountSessionRevision, () => 0);
  const userId = auth.user?.id ?? auth.session?.user.id ?? null;
  const consistent = !auth.user || !auth.session || auth.user.id === auth.session.user.id;
  const owner = auth.providerAuthState === "authenticated" && auth.identityResolved && userId
    && auth.getCurrentUserId() === userId && consistent && (!deviceOwner || deviceOwner === userId)
    ? userId : null;
  const account = useSavedNightProfile(owner ? `${owner}:${auth.accountRevision}` : null);
  return {
    owner,
    deviceOwner,
    profile: account.status === "ready" ? account.profile : null,
    pending: auth.providerAuthState !== "signed-out" && (!owner || account.status !== "ready"),
    isCurrent: () => auth.getCurrentUserId() === userId && readOwner() === deviceOwner
      && readDeviceAccountSessionRevision() === revision,
  };
}

export function useCheckSavedChoice() {
  const request = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => () => { request.current?.abort(); }, []);
  const check = useCallback(async (accountId: string | null, valid: (profile: NightProfile | null) => boolean, apply: () => void) => {
    if (request.current) return;
    if (!accountId) { apply(); return; }
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      const profile = await readSavedNightProfile(controller.signal);
      if (controller.signal.aborted) return;
      if (valid(profile)) apply();
      else setError("Your saved choices changed. Close and reopen this panel.");
    } catch {
      if (!controller.signal.aborted) setError("Could not check your saved choices. Try again.");
    } finally {
      if (request.current === controller) request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }, []);
  return { busy, error, check };
}
