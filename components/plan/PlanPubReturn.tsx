"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { createContext, useEffect, useReducer, useSyncExternalStore, type ReactNode } from "react";
import type { Route } from "next";

import EmptyState from "@/components/ui/empty-state";
import { requestsManualPlanEntry } from "@/lib/mapArrivalParams";
import { planPubReturn } from "@/lib/planAccountGate";
import { idleLookup, readPlanPub, transitionPubLookup, type PlanPub } from "@/lib/planPubLookup";
import { readProviderAnsweredAccountSignal } from "@/lib/authProviderRevision";
import { PLAN_PAINTED_HOLD_PROBE } from "@/components/plan/planEarlyChoice";
import { trackEvent } from "@/lib/analytics";
import { discardBody } from "@/lib/responseBody";
import { canonicalizePlanningIntentVenueId, readPlanningIntent, writePlanningIntent } from "@/lib/planningIntent";

/** The pub this arrival looked up, so the form can name it before the city's pub list arrives. */
export const PlanArrivedPub = createContext<PlanPub | null>(null);

function subscribeNever(): () => void { return () => {}; }
function readPath(): string { return `${window.location.pathname}${window.location.search}`; }
function serverPath(): string { return ""; }

/**
 * The prerendered form is blank. A reader with an address request or a saved
 * plan sees the opening line in its place until the composer hydrates.
 */
export function PlanPaintedHold() {
  return (
    <>
      <noscript><PlanOpening /></noscript>
      <div className="planPaintedHold" hidden suppressHydrationWarning><PlanOpening /></div>
      <script dangerouslySetInnerHTML={{ __html: PLAN_PAINTED_HOLD_PROBE }} />
    </>
  );
}

export function PlanOpening({ checkingAccount = false }: { checkingAccount?: boolean }) {
  return (
    <div className="planAccountGate" aria-busy="true">
      <EmptyState pageHeading title={checkingAccount ? "Checking your account…" : "Opening your plan…"} />
    </div>
  );
}

export default function PlanPubReturn({ children }: { children: ReactNode }) {
  const path = useSyncExternalStore(subscribeNever, readPath, serverPath);
  const router = useRouter();
  const [lookup, dispatch] = useReducer(transitionPubLookup, idleLookup);
  // The record outlives the address clean-up below, so the city's pub list can still correct its name.
  const [arrived, keepArrived] = useReducer((_: PlanPub | null, pub: PlanPub | null) => pub, null);
  useEffect(() => {
    const url = new URL(window.location.href);
    const hasReturn = url.searchParams.has("add");
    const pub = planPubReturn(`${url.pathname}${url.search}`);
    if (!hasReturn || !path) {
      dispatch(idleLookup);
      return;
    }
    dispatch({ phase: "loading", key: path });
    keepArrived(null);
    const controller = new AbortController();
    const account = readProviderAnsweredAccountSignal();
    async function resume() {
      try {
        if (!pub) throw new Error("Invalid pub link");
        const response = await fetch(`/api/venue/${encodeURIComponent(pub.venueId)}`, { signal: controller.signal });
        if (!response.ok) {
          discardBody(response);
          throw new Error("Venue lookup failed");
        }
        const body: unknown = await response.json();
        if (controller.signal.aborted) return;
        const venue = readPlanPub(body);
        if (!venue) throw new Error("Invalid pub");
        const via = requestsManualPlanEntry(url.search) ? url.searchParams.get("via") : null;
        const intent = { source: "map-search", cityId: pub.cityId, acceptedVenueId: venue.id, acceptedArea: null,
          startsAt: null, displayEvidence: { kind: "directory", observedAt: null } } as const;
        if (via === "repeat") {
          const { startRepeatNight } = await import("@/lib/planComposerHandoff");
          if (controller.signal.aborted) return;
          if (account.aborted) throw new Error("Account changed");
          if (!startRepeatNight(intent, () => window.confirm("Replace your saved draft with a new night at this pub? Cancel to keep your draft."))) {
            router.replace("/plan", { scroll: false });
            // The address change alone does not render this gate again.
            dispatch({ phase: "ready", key: path, pub: venue });
            keepArrived(venue);
            return;
          }
        } else {
          const current = via === "pub" ? null : readPlanningIntent();
          if (current?.acceptedVenueId === pub.venueId && current.cityId === pub.cityId) {
            if (venue.id !== pub.venueId && !canonicalizePlanningIntentVenueId(pub.venueId, venue.id)) throw new Error("Cannot save pub");
          } else if (current?.acceptedVenueId !== venue.id || current.cityId !== pub.cityId) {
            if (!writePlanningIntent(intent)) throw new Error("Cannot save pub");
          }
        }
        url.searchParams.delete("add");
        url.searchParams.delete("addCity");
        if (via === "pub" || via === "repeat") url.searchParams.delete("via");
        router.replace<string>(`${url.pathname}${url.search}${url.hash}` as Route, { scroll: false });
        dispatch({ phase: "ready", key: path, pub: venue });
        keepArrived(venue);
        trackEvent("plan_pub_loaded");
      } catch {
        if (controller.signal.aborted) return;
        dispatch({ phase: "failed", key: path });
        trackEvent("plan_pub_load_failed");
      }
    }
    void resume();
    return () => controller.abort();
  }, [path, router]);
  if (lookup.phase === "failed" && lookup.key === path) return (
    <div className="planAccountGate" role="alert">
      <EmptyState pageHeading title="Couldn’t load this pub." action={<Link href="/plan" prefetch={false}>Open my plan</Link>}>
        Refresh to try again.
      </EmptyState>
    </div>
  );
  const hasReturn = new URL(path, "https://pubmax.invalid").searchParams.has("add");
  const opened = lookup.phase === "ready" && lookup.key === path;
  // The prerendered document has no address, so it carries the form.
  return !hasReturn || opened ? <PlanArrivedPub value={arrived}>{children}</PlanArrivedPub> : <PlanOpening />;
}
