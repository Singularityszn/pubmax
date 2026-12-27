"use client";

import type { ShortlistAreaGroup } from "./PlanShortlistForm";
import dynamic from "next/dynamic";
import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";

import { hasStoredBrowserSession } from "@/lib/authClient";
import { safeLocalStorage } from "@/lib/safeStorage";
import { useClientReady } from "@/lib/useClientReady";
import { useAuth } from "@/components/auth/authContext";
import { usePlanAccountGeneration } from "@/components/auth/useLiveAccountGeneration";
import { useViewerSession } from "@/components/auth/useViewerSession";

import { loadPlanComposer } from "./loadPlanComposer";
import PlanAccountGate from "./PlanAccountGate";

const PlanMeeting = dynamic(() => import("./PlanMeeting"), { loading: () => <p role="status">Checking your Plan…</p> });
const ShortlistForm = dynamic(() => import("./PlanShortlistForm"), { loading: () => null });
const ComparisonShortlist = dynamic(() => import("./ComparisonShortlist"), { loading: () => null });

export default function PlanShortlistEntry({
  areas,
  children,
}: {
  areas: ShortlistAreaGroup[];
  children: ReactNode;
}) {
  const query = useSearchParams();
  const { user, accountRevision } = useAuth();
  const session = useViewerSession();
  // The gate renders its children only after account and pub recovery.
  // Use that wait for the download when this device has a session.
  useEffect(() => {
    if (query?.has("shortlist") || query?.get("meeting") === "1") return;
    if (hasStoredBrowserSession(safeLocalStorage())) void loadPlanComposer().catch(() => {});
  }, [query]);
  const [lastOwner, setLastOwner] = useState<string | null>(user?.id ?? null);
  const currentOwner = user?.id ?? (session.signedOut ? null : lastOwner);
  if (currentOwner !== lastOwner) setLastOwner(currentOwner);
  const generation = usePlanAccountGeneration(currentOwner);
  const ready = useClientReady();
  const [clearedGeneration, setClearedGeneration] = useState(generation);
  const hasComparison = query?.has("comparison");
  if (!hasComparison && clearedGeneration !== generation) setClearedGeneration(generation);
  useLayoutEffect(() => {
    if (!generation) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("comparison")) return;
    url.searchParams.delete("comparison");
    url.searchParams.delete("shortlist");
    // Next must publish the cleared query before another account can start a vote.
    window.history.replaceState(null, "", `${url.pathname}${url.search}${url.hash}`);
  }, [generation]);
  if (ready && query?.get("meeting") === "1") return <PlanMeeting />;
  if (hasComparison && generation !== clearedGeneration) return children;
  if (!ready || !query?.has("shortlist")) return children;
  return (
    <PlanAccountGate>
      {hasComparison
        ? <ComparisonShortlist key={`${query.toString()}:${user?.id}:${accountRevision}`} comparison={query.get("comparison") ?? ""} />
        : <ShortlistForm key={query.toString()} matchDay={query.has("match")} areas={areas} anchor={query.get("pub")} initialArea={query.get("area") ?? ""} />}
    </PlanAccountGate>
  );
}
