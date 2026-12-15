"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import type { Route } from "next";

import EmptyState from "@/components/ui/empty-state";
import { requestsManualPlanEntry } from "@/lib/mapArrivalParams";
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
  const [failedPath, setFailedPath] = useState("");
  useEffect(() => {
    const url = new URL(window.location.href);
    const hasReturn = url.searchParams.has("add");
    const pub = planPubReturn(`${url.pathname}${url.search}`);
    if (!hasReturn) return;
    const controller = new AbortController();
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
        const venue = (body as { venue?: { id?: unknown } } | null)?.venue;
        if (typeof venue?.id !== "string" || !/^[A-Za-z0-9:_-]{1,128}$/.test(venue.id)) throw new Error("Invalid pub");
        // An explicit addition starts a manual stop. A normal login return keeps its Near or Pal context.
        const fromPubPage = requestsManualPlanEntry(url.search) && url.searchParams.get("via") === "pub";
        const current = fromPubPage ? null : readPlanningIntent();
        if (current?.acceptedVenueId === pub.venueId && current.cityId === pub.cityId) {
          if (venue.id !== pub.venueId && !canonicalizePlanningIntentVenueId(pub.venueId, venue.id)) throw new Error("Cannot save pub");
        } else if (current?.acceptedVenueId !== venue.id || current.cityId !== pub.cityId) {
          if (!writePlanningIntent({ source: "map-search", cityId: pub.cityId, acceptedVenueId: venue.id, acceptedArea: null, startsAt: null, displayEvidence: { kind: "directory", observedAt: null } })) throw new Error("Cannot save pub");
        }
        const completed = `${url.pathname}${url.search}`;
        url.searchParams.delete("add");
        url.searchParams.delete("addCity");
        if (fromPubPage) url.searchParams.delete("via");
        router.replace<string>(`${url.pathname}${url.search}${url.hash}` as Route, { scroll: false });
        setCompletedPath(completed);
      } catch {
        if (!controller.signal.aborted) setFailedPath(path);
      }
    }
    void resume();
    return () => controller.abort();
  }, [path, router]);
  if (path && failedPath === path) return (
    <div className="planAccountGate" role="alert">
      <EmptyState pageHeading title="Couldn’t load this pub." action={<Link href="/plan" prefetch={false}>Open my plan</Link>}>
        Refresh to try again.
      </EmptyState>
    </div>
  );
  const hasReturn = new URL(path, "https://pubmax.invalid").searchParams.has("add");
  return path && (!hasReturn || completedPath === path) ? children : <PlanOpening />;
}
