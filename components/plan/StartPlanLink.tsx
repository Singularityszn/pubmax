"use client";

import { useRouter } from "next/navigation";
import { useState, type MouseEvent, type ReactNode } from "react";
import type { Route } from "next";
import PendingLink from "@/components/nav/PendingLink";
import type { CityId } from "@/lib/cities";
import { cityAwareMapPath } from "@/lib/cityMapHref";
import type { TrainCrawl } from "@/lib/planDraft";
import type { PlanDraftStop, startPlanDraft } from "@/lib/startPlanDraft";

type StartDraft = typeof startPlanDraft;

/** The planner's draft code is large, so it arrives when the reader reaches for the link and not with the page. */
const loadStartDraft = (): Promise<StartDraft> => import("@/lib/startPlanDraft").then((draft) => draft.startPlanDraft);

/** Opens the planner with these pubs already in it. */
export default function StartPlanLink({ stops, children, draftTitle, planHref = "/plan", city = "london", train, ...props }: {
  stops: readonly PlanDraftStop[]; children: ReactNode; className?: string; draftTitle?: string; planHref?: Route; city?: CityId; train?: TrainCrawl;
}) {
  const router = useRouter();
  const [startDraft, setStartDraft] = useState<StartDraft | null>(null);
  // A browser that cannot hold a draft, or whose script has not arrived, still gets the pubs, in order, on the map.
  const onMap = cityAwareMapPath(city, new URLSearchParams({ mode: "build", pubs: stops.map((stop) => stop.id).join(",") })) as Route;
  const reach = () => { if (!startDraft) void loadStartDraft().then((ready) => setStartDraft(() => ready), () => undefined); };
  const draft = (run: StartDraft) => run(stops, () =>
    window.confirm("Replace your unfinished plan? Cancel to keep it."), { cityId: city, title: draftTitle, trainCrawl: train });

  function start(event: MouseEvent) {
    if (startDraft) {
      const result = draft(startDraft);
      if (result === "started" || result === "withheld") return;
      event.preventDefault();
      if (result === "unsaved") router.push<string>(onMap);
      return;
    }
    // A new tab opens the map with these pubs, which needs no draft.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void loadStartDraft().then((run) => {
      const result = draft(run);
      if (result !== "kept") router.push<string>(result === "unsaved" ? onMap : planHref);
    }, () => router.push<string>(onMap));
  }
  return (
    <PendingLink {...props} href={startDraft ? planHref : onMap} onClick={start} onPointerEnter={reach} onPointerDown={reach} onFocus={reach}>
      {children}
    </PendingLink>
  );
}
