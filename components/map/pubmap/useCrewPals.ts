"use client";

import { useEffect, useState } from "react";

import { isPlanActiveNow, readOwnedActivePlan, subscribeActivePlan } from "@/lib/activePlan";
import { useAuth } from "@/components/auth/authContext";
import { useOwnedActivePlan } from "@/components/night/useOwnedActivePlan";
import { crewPalsFromBody, type CrewPal } from "@/lib/crewPals";
import { discardBody } from "@/lib/responseBody";
import { fetchPlanSeat } from "@/lib/planSessionCapability";

// Pals walk together: the opted-in Pals of the crew of the plan that is on
// tonight, read once per plan from GET /api/plans/[id]/pals. The plan's own
// HttpOnly session rides the request (its cookie path is /api/plans/<id>), so
// only a member learns anything; a preview, a failure or no plan is no crew.

const NO_CREW: readonly CrewPal[] = [];

export function useCrewPals(): readonly CrewPal[] {
  const ref = useOwnedActivePlan();
  const { getCurrentUserId } = useAuth();
  const source = ref ? `${ref.ownerId ?? ""}:${ref.id}` : null;
  const [loaded, setLoaded] = useState<{ source: string | null; pals: readonly CrewPal[] } | null>(null);

  useEffect(() => {
    if (!source) return;
    let active = true;
    let loadedPlanId = "";
    let controller: AbortController | null = null;

    const load = () => {
      const ref = readOwnedActivePlan(getCurrentUserId());
      if (!ref || !isPlanActiveNow(ref, Date.now())) {
        controller?.abort();
        loadedPlanId = "";
        if (active) setLoaded(null);
        return;
      }
      if (ref.id === loadedPlanId) return;
      loadedPlanId = ref.id;
      controller?.abort();
      const request = new AbortController();
      controller = request;
      if (active) setLoaded(null);
      fetchPlanSeat(`/api/plans/${ref.id}/pals`, { cache: "no-store", signal: request.signal })
        .then((response) => {
          if (response.ok) return response.json();
          discardBody(response);
          return null;
        })
        .then((body: unknown) => {
          if (active && controller === request) setLoaded({ source, pals: crewPalsFromBody(body) });
        })
        .catch(() => {
          // No crew Pals is the honest answer to a failed read.
        });
    };

    load();
    const unsubscribe = subscribeActivePlan(load);
    return () => {
      active = false;
      controller?.abort();
      unsubscribe();
    };
  }, [source, getCurrentUserId]);

  return ref && loaded?.source === source ? loaded.pals : NO_CREW;
}
