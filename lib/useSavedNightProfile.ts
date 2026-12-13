"use client";

import { useEffect, useMemo, useState } from "react";
import { authedActionFetch } from "@/lib/authedFetch";
import { cleanNightProfile, type NightProfile } from "@/lib/nightProfile";
import { discardBody } from "@/lib/responseBody";

export type SavedNightProfileState = {
  profile: NightProfile | null;
  status: "signed-out" | "loading" | "ready" | "unavailable";
};

type OwnedProfileState = SavedNightProfileState & { request: object | null };

export async function readSavedNightProfile(signal: AbortSignal): Promise<NightProfile | null> {
  const response = await authedActionFetch("/api/me/night-profile", {
    method: "GET",
    cache: "no-store",
    signal,
  }, { requiresIdentity: true });
  if (!response.ok) {
    discardBody(response);
    throw new Error("Night Profile unavailable");
  }
  const body: unknown = await response.json();
  const raw = body && typeof body === "object" && "profile" in body ? body.profile : undefined;
  const profile = raw === null ? null : cleanNightProfile(raw);
  if (raw !== null && !profile) throw new Error("Invalid Night Profile");
  return profile;
}

/** Pass an account ID plus its session revision. A changed key immediately hides the old answer. */
export function useSavedNightProfile(ownerKey: string | null): SavedNightProfileState {
  const request = useMemo(() => ({ ownerKey }), [ownerKey]);
  const [state, setState] = useState<OwnedProfileState>({ request: null, profile: null, status: "signed-out" });
  useEffect(() => {
    if (!ownerKey) return;
    const controller = new AbortController();
    void readSavedNightProfile(controller.signal).then((profile) => {
      if (controller.signal.aborted) return;
      setState({ request, profile, status: "ready" });
    }).catch(() => {
      if (!controller.signal.aborted) setState({ request, profile: null, status: "unavailable" });
    });
    return () => controller.abort();
  }, [ownerKey, request]);
  if (!ownerKey) return { profile: null, status: "signed-out" };
  if (state.request !== request) return { profile: null, status: "loading" };
  return { profile: state.profile, status: state.status };
}
