"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSavedChoiceOwner } from "@/components/auth/useSavedChoiceOwner";
import { readSavedNightProfile, useSavedNightProfile } from "@/lib/useSavedNightProfile";
import type { NightProfile } from "@/lib/nightProfile";

export function useSavedChoiceAccount() {
  const { owner, deviceOwner, isCurrent, signedOut, accountRevision } = useSavedChoiceOwner();
  const account = useSavedNightProfile(owner ? `${owner}:${accountRevision}` : null);
  return {
    owner,
    deviceOwner,
    profile: account.status === "ready" ? account.profile : null,
    pending: !signedOut && (!owner || account.status !== "ready"),
    isCurrent,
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
