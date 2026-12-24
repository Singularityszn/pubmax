"use client";

import { useRouter } from "next/navigation";
import type { MouseEvent, ReactNode } from "react";
import type { Route } from "next";
import PendingLink from "@/components/nav/PendingLink";
import { cityAwareMapPath } from "@/lib/cityMapHref";
import { startPlanDraft, type PlanDraftStop } from "@/lib/startPlanDraft";

/** Opens the planner with these London pubs already in it. */
export default function StartPlanLink({ stops, children, ...props }: {
  stops: readonly PlanDraftStop[]; children: ReactNode; className?: string;
}) {
  const router = useRouter();
  function start(event: MouseEvent) {
    const result = startPlanDraft(stops, () => window.confirm("You’ve already started a plan. Replace it with this one? Cancel to keep yours."));
    if (result === "started" || result === "withheld") return;
    event.preventDefault();
    // A browser that cannot hold a draft still gets the pubs, in order, on the map.
    if (result === "unsaved") router.push<string>(cityAwareMapPath("london", new URLSearchParams({ mode: "build", pubs: stops.map((stop) => stop.id).join(",") })) as Route);
  }
  return <PendingLink {...props} href="/plan" onClick={start}>{children}</PendingLink>;
}
