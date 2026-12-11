"use client";

import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth/AuthProvider";
import { authedFetch } from "@/lib/authedFetch";
import { OPEN_TO_NEW_PEOPLE_CHANGED } from "@/lib/openToNewPeople";

export function useOpenToNewPeople(active: boolean): boolean {
  const { accountRevision, providerAuthState } = useAuth();
  const scope = `${accountRevision}:${providerAuthState}`;
  const [answer, setAnswer] = useState<{ scope: string; enabled: boolean } | null>(null);
  useEffect(() => {
    if (!active || providerAuthState !== "authenticated") return;
    let controller: AbortController | null = null;
    const refresh = () => {
      controller?.abort();
      const attempt = new AbortController();
      controller = attempt;
      setAnswer(null);
      void authedFetch("/api/account", { cache: "no-store", signal: attempt.signal }, { requiresIdentity: true })
        .then(async response => {
          const body: unknown = await response.json();
          if (attempt.signal.aborted) return;
          const enabled = response.ok && !!body && typeof body === "object" &&
            "openToNewPeople" in body && body.openToNewPeople === true;
          setAnswer({ scope, enabled });
        }).catch(() => { if (!attempt.signal.aborted) setAnswer({ scope, enabled: false }); });
    };
    const visibility = () => { if (document.visibilityState === "visible") refresh(); };
    refresh();
    window.addEventListener(OPEN_TO_NEW_PEOPLE_CHANGED, refresh);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      controller?.abort();
      window.removeEventListener(OPEN_TO_NEW_PEOPLE_CHANGED, refresh);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [active, providerAuthState, scope]);
  return active && providerAuthState === "authenticated" && answer?.scope === scope && answer.enabled;
}
