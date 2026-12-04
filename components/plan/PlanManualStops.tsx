"use client";

import { useRef, useState } from "react";

import type { DraftStop } from "@/components/plan/PlanComposer";
import PlanOwnCrawlSearch from "@/components/plan/PlanOwnCrawlSearch";
import PlanStopList, { type PlanStopListProps } from "@/components/plan/PlanStopList";
import { MAX_PLAN_STOP_COUNT } from "@/lib/planStopCount";
import { moveItem } from "@/lib/planStopReorder";
import type { PlanVenueOption } from "@/lib/planVenueOptions";

type Prices = Pick<PlanStopListProps, "publicPriceAbsent" | "zoneIndex" | "allowPintPrices">;

export default function PlanManualStops({
  stops, displayStops = stops, venues, measured, onChange, indexStatus, onRetry, prices, lockedFirstVenueId,
}: {
  stops: DraftStop[];
  lockedFirstVenueId?: string | null;
  displayStops?: readonly DraftStop[];
  venues: readonly PlanVenueOption[];
  measured: PlanStopListProps["measured"];
  onChange: (stops: DraftStop[], status: string) => void;
  indexStatus: "reading" | "read" | "failed";
  onRetry: () => void;
  prices: Prices;
}) {
  const [replacementKey, setReplacementKey] = useState<number | null>(null);
  const finder = useRef<HTMLDivElement>(null);
  const replacement = stops.find((stop) => stop.key === replacementKey);
  const selected = new Set(stops.map((stop) => stop.venueId));
  const last = venues.find((pub) => pub.id === (replacement ?? stops.at(-1))?.venueId);

  function choose(pub: PlanVenueOption) {
    if (selected.has(pub.id)) return;
    if (!replacement && stops.length >= MAX_PLAN_STOP_COUNT) return;
    const key = replacement?.key ?? Math.max(0, ...stops.map((stop) => stop.key)) + 1;
    const stop: DraftStop = { key, venueId: pub.id, venueName: pub.name, alternatives: [] };
    onChange(replacement ? stops.map((current) => current.key === key ? stop : current) : [...stops, stop],
      replacement ? `Swapped to ${pub.name}.` : `${pub.name} added.`);
    setReplacementKey(null);
  }

  return (
    <>
      {stops.length < MAX_PLAN_STOP_COUNT || replacement ? (
        <div ref={finder}>
          <PlanOwnCrawlSearch key={replacement?.key ?? "add"} pubs={venues} selected={selected}
            lastStop={last} indexStatus={indexStatus} onRetry={onRetry} onPick={choose}
            replacing={replacement?.venueName}
            onCancel={replacement ? () => setReplacementKey(null) : undefined} />
        </div>
      ) : null}
      {stops.length > 0 ? (
        <fieldset className="planComposer__stops">
          <legend>Stops</legend>
          {stops.length > 1 ? <p className="planOwnCrawl__dragHint">Hold and drag to reorder.</p> : null}
          <PlanStopList stops={displayStops} ownCrawl heldVenueId={lockedFirstVenueId} removeDisabled={(_, index) => Boolean(lockedFirstVenueId && index === 0)} measured={measured} venues={venues} refreshKey={0} removable {...prices}
            onManualSwap={(key) => {
              setReplacementKey(key);
              requestAnimationFrame(() => finder.current?.querySelector("input")?.focus());
            }}
            onRemove={(key) => {
              const removed = stops.find((stop) => stop.key === key);
              if (!removed) return;
              onChange(stops.filter((stop) => stop.key !== key), `${removed.venueName} removed.`);
              if (key === replacementKey) setReplacementKey(null);
            }}
            onReorder={(from, to) => { if (lockedFirstVenueId && (from === 0 || to === 0)) return; onChange(moveItem(stops, from, to), `Stop moved to place ${to + 1}.`); }} />
        </fieldset>
      ) : null}
    </>
  );
}
