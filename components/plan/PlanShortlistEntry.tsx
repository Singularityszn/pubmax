"use client";

import dynamic from "next/dynamic";
import type { ReactNode } from "react";
import { useSearchParams } from "next/navigation";

import { useClientReady } from "@/lib/useClientReady";

import PlanAccountGate from "./PlanAccountGate";

const ShortlistForm = dynamic(() => import("./PlanShortlistForm"), { loading: () => null });

export default function PlanShortlistEntry({
  areas,
  children,
}: {
  areas: { slug: string; name: string }[];
  children: ReactNode;
}) {
  const query = useSearchParams();
  const ready = useClientReady();
  if (!ready || !query?.has("shortlist")) return children;
  return (
    <PlanAccountGate>
      <ShortlistForm key={query.toString()} matchDay={query.has("match")} areas={areas} anchor={query.get("pub")} initialArea={query.get("area") ?? ""} />
    </PlanAccountGate>
  );
}
