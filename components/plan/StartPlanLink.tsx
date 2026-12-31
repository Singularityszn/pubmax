"use client";

import { useRouter } from "next/navigation";
import { useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import type { Route } from "next";
import PendingLink from "@/components/nav/PendingLink";
import type { CityId } from "@/lib/cities";
import { cityAwareMapPath } from "@/lib/cityMapHref";
import { startPlanDraft, type PlanDraftStop } from "@/lib/startPlanDraft";
import type { TrainCrawl } from "@/lib/trainCrawl";

const noSubscription = () => () => {};

/** Opens the planner with these pubs already in it. */
export default function StartPlanLink({ stops, children, draftTitle, city = "london", train, ...props }: {
  stops: readonly PlanDraftStop[]; children: ReactNode; className?: string; draftTitle?: string; city?: CityId; train?: TrainCrawl;
}) {
  const router = useRouter();
  const scripted = useSyncExternalStore(noSubscription, () => true, () => false);
  // A browser that cannot hold a draft, or whose script has not started, still gets the pubs, in order, on the map.
  const onMap = cityAwareMapPath(city, new URLSearchParams({ mode: "build", pubs: stops.map((stop) => stop.id).join(",") })) as Route;
  function start(event: MouseEvent) {
    const result = startPlanDraft(stops, () =>
      window.confirm("You’ve already started a plan. Replace it with this one? Cancel to keep yours."), { cityId: city, title: draftTitle, trainCrawl: train });
    if (result === "started" || result === "withheld") return;
    event.preventDefault();
    if (result === "unsaved") router.push<string>(onMap);
  }
  return <PendingLink {...props} href={scripted ? "/plan" : onMap} onClick={start}>{children}</PendingLink>;
}
