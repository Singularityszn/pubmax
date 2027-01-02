"use client";

import { useEffect, useMemo, useState } from "react";

import {
  isPlanActiveNow,
  readOwnedActivePlan,
  subscribeActivePlan,
} from "@/lib/activePlan";
import { useAuth } from "@/components/auth/authContext";
import { useOwnedActivePlan } from "@/components/night/useOwnedActivePlan";
import { planNextStopVenue } from "@/lib/activePlanRoute";
import { nightProgress } from "@/lib/nightProgress";
import type { PlanState, PlanStopDTO } from "@/lib/plan";
import type { Venue } from "@/lib/venues";
import { fetchPlanSeat } from "@/lib/planSessionCapability";

// C2 — the map's view of "is a plan on tonight, and what are its stops". Reuses
// the SAME client pointer (lib/activePlan) that drives the Night Mode shell card:
// when a plan is inside its active window we pull its ordered stops so the map
// can draw them through the existing crawl route paint. No active plan (or a
// pointer that's aged out of its window) → empty stops → no overlay. This hook
// carries data only; PubMap resolves the stops to venues against its live venue
// index and hands them to the existing `route` prop — one paint path, no second
// route renderer.

// Re-check the active-time window on this cadence so a plan that ages out of its
// span (start + POST) retires the map overlay without a navigation, mirroring
// useActivePlan's own WINDOW_TICK_MS. The window edges are hours wide, so 60s is
// plenty and stays off the paint/RAF hot path.
const WINDOW_TICK_MS = 60_000;
type Tonight = { stops: PlanStopDTO[]; /** The last stop with a check-in or skip, which is the one before the next stop. */ reached: number | null };
const NOTHING: Tonight = { stops: [], reached: null };

function tonightFrom(body: PlanState | null): Tonight {
  if (!body || !Array.isArray(body.stops)) return NOTHING;
  const { stops, actions, next } = nightProgress(body);
  return { stops: body.stops, reached: actions.length ? (next ? stops.indexOf(next) : stops.length) - 1 : null };
}

/**
 * Ordered stops of the plan that's on tonight, or [] when nothing is live.
 * SSR-safe: returns [] on the server / first paint (the active-plan pointer is
 * client-only), then upgrades after mount — no hydration mismatch.
 */
export function useActivePlanRoute(): Tonight {
  const ref = useOwnedActivePlan();
  const { getCurrentUserId } = useAuth();
  const source = ref ? `${ref.ownerId ?? ""}:${ref.id}` : null;
  const [loaded, setLoaded] = useState<{ source: string | null; tonight: Tonight } | null>(null);

  useEffect(() => {
    if (!source) return;
    let active = true;
    // Keep the overlay tied to the canonical plan read. A creator can save a
    // new route revision in another tab, so same-plan focus/timer events must
    // be allowed to refresh stops rather than being short-circuited by id.
    let requestController: AbortController | null = null;
    let loadedPlanId = "";

    const load = () => {
      const ref = readOwnedActivePlan(getCurrentUserId());
      if (!ref || !isPlanActiveNow(ref, Date.now())) {
        requestController?.abort();
        requestController = null;
        loadedPlanId = "";
        if (active) setLoaded(null);
        return;
      }
      if (loadedPlanId !== ref.id) {
        loadedPlanId = ref.id;
        if (active) setLoaded(null);
      }
      requestController?.abort();
      requestController = new AbortController();
      const controller = requestController;
      fetchPlanSeat(`/api/plans/${ref.id}`, { cache: "no-store", signal: controller.signal })
        .then((res) => (res.ok ? res.json() : null))
        .then((body: PlanState | null) => {
          if (!active || controller !== requestController) return;
          setLoaded({ source, tonight: tonightFrom(body) });
        })
        .catch((error: unknown) => {
          if (!active || controller !== requestController) return;
          if (error instanceof DOMException && error.name === "AbortError") return;
          // Keep the last verified overlay during a transient refresh failure.
          // A new plan id was already cleared above, so this cannot show the
          // previous plan over a different active plan.
        });
    };

    load();
    const unsub = subscribeActivePlan(load);
    const timer = window.setInterval(load, WINDOW_TICK_MS);
    return () => {
      active = false;
      requestController?.abort();
      unsub();
      window.clearInterval(timer);
    };
  }, [source, getCurrentUserId]);

  return ref && loaded?.source === source ? loaded.tonight : NOTHING;
}

/**
 * Is the route on the map tonight's plan (not a crawl the reader is building),
 * and the stop after the one the night is at, where the map Pal waits. A
 * check-in on the plan says where that is (`reached`). Before the first one it
 * is the person's own cursor (`ActivePlanRef.stopIndex`, moved only by a tap). The cursor is a plain read of the
 * pointer: unlike useActivePlan it restores nothing on the server, and it is
 * 0 on the server and first paint.
 *
 * Ownership comes from the presentation itself (`routeMappedActive` from
 * useMapPlanPresentation), never from matching stops: a crawl the reader
 * builds and maps owns the map even when its pubs are tonight's pubs.
 */
export function useActivePlanPalNextStop(
  stops: readonly PlanStopDTO[],
  activePlanRoute: readonly Venue[],
  routeMappedActive: boolean,
  venueById: ReadonlyMap<string, Venue>,
  reached: number | null = null,
): { routeIsActivePlan: boolean; activePlanHref: string | null; palNextStop: { venueId: string; name: string } | null } {
  const ref = useOwnedActivePlan();
  const stopIndex = reached ?? ref?.stopIndex ?? 0;
  const routeIsActivePlan = Boolean(ref) && !routeMappedActive && activePlanRoute.length > 1;
  const palNextStop = useMemo(() => {
    if (!routeIsActivePlan) return null;
    const next = planNextStopVenue(stops, stopIndex, venueById);
    return next ? { venueId: next.id, name: next.name } : null;
  }, [routeIsActivePlan, stops, stopIndex, venueById]);
  return { routeIsActivePlan, activePlanHref: routeIsActivePlan ? `/plan/${ref!.id}` : null, palNextStop };
}
