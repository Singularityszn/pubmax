"use client";

import dynamic from "next/dynamic";
import { useLayoutEffect, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";

import { useClientReady } from "@/lib/useClientReady";
import { useAuth } from "@/components/auth/authContext";
import { useLiveAccountGeneration } from "@/components/auth/useLiveAccountGeneration";
import { useViewerSession } from "@/components/auth/useViewerSession";

import PlanAccountGate from "./PlanAccountGate";

const ShortlistForm = dynamic(() => import("./PlanShortlistForm"), { loading: () => null });
const ComparisonShortlist = dynamic(() => import("./ComparisonShortlist"), { loading: () => null });

export default function PlanShortlistEntry({
  areas,
  children,
}: {
  areas: { slug: string; name: string }[];
  children: ReactNode;
}) {
  const query = useSearchParams();
  const { user, accountRevision } = useAuth();
  const session = useViewerSession();
  const [lastOwner, setLastOwner] = useState<string | null>(user?.id ?? null);
  const currentOwner = user?.id ?? (session.signedOut ? null : lastOwner);
  if (currentOwner !== lastOwner) setLastOwner(currentOwner);
  const generation = useLiveAccountGeneration(currentOwner);
  const ready = useClientReady();
  useLayoutEffect(() => {
    if (!generation) return;
    const url = new URL(window.location.href);
    if (!url.searchParams.has("comparison")) return;
    url.searchParams.delete("comparison");
    url.searchParams.delete("shortlist");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, [generation]);
  if (generation && query?.has("comparison")) return children;
  if (!ready || !query?.has("shortlist")) return children;
  return (
    <PlanAccountGate>
      {query.has("comparison")
        ? <ComparisonShortlist key={`${query.toString()}:${user?.id}:${accountRevision}`} comparison={query.get("comparison") ?? ""} />
        : <ShortlistForm key={query.toString()} matchDay={query.has("match")} areas={areas} anchor={query.get("pub")} initialArea={query.get("area") ?? ""} />}
    </PlanAccountGate>
  );
}
