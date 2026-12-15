"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Route } from "next";

import EmptyState from "@/components/ui/empty-state";
import { planPubReturn } from "@/lib/planAccountGate";
import { discardBody } from "@/lib/responseBody";
import { canonicalizePlanningIntentVenueId, readPlanningIntent, writePlanningIntent } from "@/lib/planningIntent";

function subscribeNever(): () => void { return () => {}; }
function readPath(): string { return `${window.location.pathname}${window.location.search}`; }
function serverPath(): string { return ""; }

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
  const [completedPath, setCompletedPath] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const url = new URL(window.location.href);
    const hasReturn = url.searchParams.has("add");
    const pub = planPubReturn(`${url.pathname}${url.search}`);
    if (!hasReturn) return;
    const controller = new AbortController();
    async function resume() {
      try {
        if (pub) {
          const response = await fetch(`/api/venue/${encodeURIComponent(pub.venueId)}`, { signal: controller.signal });
          if (!response.ok) discardBody(response);
          if (!response.ok && response.status !== 404) throw new Error("Venue lookup failed");
          if (response.ok) {
            const body: unknown = await response.json();
            if (controller.signal.aborted) return;
            const venue = (body as { venue?: { id?: unknown } }).venue;
            if (typeof venue?.id === "string" && /^[A-Za-z0-9:_-]{1,128}$/.test(venue.id)) {
              const current = readPlanningIntent();
              if (current?.acceptedVenueId === pub.venueId && current.cityId === pub.cityId) {
                if (venue.id !== pub.venueId && !canonicalizePlanningIntentVenueId(pub.venueId, venue.id)) throw new Error("Cannot save pub");
              } else if (current?.acceptedVenueId !== venue.id || current.cityId !== pub.cityId) {
                if (!writePlanningIntent({ source: "map-search", cityId: pub.cityId, acceptedVenueId: venue.id, acceptedArea: null, startsAt: null, displayEvidence: { kind: "directory", observedAt: null } })) throw new Error("Cannot save pub");
              }
            }
          }
        }
        if (controller.signal.aborted) return;
        const completed = `${url.pathname}${url.search}`;
        url.searchParams.delete("add");
        url.searchParams.delete("addCity");
        router.replace<string>(`${url.pathname}${url.search}${url.hash}` as Route, { scroll: false });
        setCompletedPath(completed);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }
    void resume();
    return () => controller.abort();
  }, [path, router]);
  if (failed) return <div role="alert">Couldn’t load this pub. Refresh to try again.</div>;
  const hasReturn = new URL(path, "https://pubmax.invalid").searchParams.has("add");
  return path && (!hasReturn || completedPath === path) ? children : <PlanOpening />;
}
