"use client";

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import PlanAreaStep from "@/components/plan/PlanAreaStep";
import type { DraftStop } from "@/components/plan/PlanComposer";
import PlanNightAround from "@/components/plan/PlanNightAround";
import PlanOwnCrawlSearch from "@/components/plan/PlanOwnCrawlSearch";
import dynamic from "next/dynamic";
import PlanStopList, { type PlanStopListProps } from "@/components/plan/PlanStopList";
import { trackEvent } from "@/lib/analytics";
import { CITIES, type CityId } from "@/lib/cities";
import { isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { getNightAreasForCity } from "@/lib/nightAreas";
import { planNightAround, type PlanAreaPricedCounts } from "@/lib/planAreaPubs";
import { MAX_PLAN_STOP_COUNT } from "@/lib/planStopCount";
import { moveItem } from "@/lib/planStopReorder";
import { usePhoneLayout } from "@/lib/usePhoneLayout";
import { offeredPlanPubs, type PlanVenueOption } from "@/lib/planVenueOptions";

const PlanPubPicker = dynamic(() => import("@/components/plan/PlanPubPicker"), {
  loading: () => <p role="status">Loading pubs…</p>,
});

type Prices = Pick<PlanStopListProps, "publicPriceAbsent" | "zoneIndex" | "allowPintPrices">;

export default function PlanManualStops({
  stops, displayStops = stops, venues, measured, train, onChange, indexStatus, onRetry, prices, lockedFirstVenueId, swapVenueId, areaCityId, areaPricedCounts, initialArea, perHead, eventScheduled,
}: {
  /** The create sheet passes its city, which supplies the area choices. */
  areaCityId?: CityId;
  areaPricedCounts?: PlanAreaPricedCounts;
  initialArea?: string | null;
  perHead?: string;
  eventScheduled?: boolean;
  stops: DraftStop[];
  lockedFirstVenueId?: string | null;
  /** Opens with the search ready to replace this stop. */
  swapVenueId?: string | null;
  displayStops?: readonly DraftStop[];
  venues: readonly PlanVenueOption[];
  measured: PlanStopListProps["measured"];
  train?: PlanStopListProps["train"];
  onChange: (stops: DraftStop[], status: string) => void;
  indexStatus: "reading" | "read" | "failed";
  onRetry: () => void;
  prices: Prices;
}) {
  const phone = usePhoneLayout();
  // A reader who arrives with a pub sees that pub first, not the area list.
  const [arrivedWithPub] = useState(stops.length > 0);
  const [replacementKey, setReplacementKey] = useState<number | null>(() => stops.find((stop) => stop.venueId === swapVenueId)?.key ?? null);
  const [areaSlug, setAreaSlug] = useState<string | null>(null);
  const areas = useMemo(() => areaCityId ? getNightAreasForCity(areaCityId) : null, [areaCityId]);
  const offered = useMemo(() => offeredPlanPubs(venues), [venues]);
  const finder = useRef<HTMLDivElement>(null);
  const routeRef = useRef<HTMLFieldSetElement>(null);
  const tappedAt = useRef<{ button: HTMLElement; top: number } | null>(null);
  const focusFinder = () => finder.current?.querySelector("input")?.focus();
  useEffect(() => { if (swapVenueId) focusFinder(); }, [swapVenueId]);
  const replacement = stops.find((stop) => stop.key === replacementKey);
  const selected = new Set(stops.map((stop) => stop.venueId));
  const last = venues.find((pub) => pub.id === (replacement ?? stops.at(-1))?.venueId);

  const allowPintPrices = prices.allowPintPrices !== false;
  const onlyPub = stops.length === 1 && !eventScheduled ? last : undefined;
  const nightPubs = useMemo(() => onlyPub ? planNightAround(onlyPub, offered, allowPintPrices) : [], [onlyPub, offered, allowPintPrices]);

  function choose(pub: PlanVenueOption) {
    if (selected.has(pub.id)) return;
    if (!replacement && stops.length >= MAX_PLAN_STOP_COUNT) return;
    const key = replacement?.key ?? Math.max(0, ...stops.map((stop) => stop.key)) + 1;
    const stop: DraftStop = { key, venueId: pub.id, venueName: pub.name, alternatives: [] };
    onChange(replacement ? stops.map((current) => current.key === key ? stop : current) : [...stops, stop],
      replacement ? `Swapped to ${pub.name}.` : `${pub.name} added.`);
    setReplacementKey(null);
  }

  const nextKey = () => Math.max(0, ...stops.map((stop) => stop.key)) + 1;

  function remove(key: number) {
    const removed = stops.find((stop) => stop.key === key);
    if (!removed || (lockedFirstVenueId && stops[0] === removed)) return;
    onChange(stops.filter((stop) => stop.key !== key), `${removed.venueName} removed.`);
    if (key === replacementKey) setReplacementKey(null);
  }

  function reorder(from: number, to: number) {
    if (lockedFirstVenueId && (from === 0 || to === 0)) return;
    onChange(moveItem(stops, from, to), `Stop moved to place ${to + 1}.`);
  }

  // The route grows above the area's pubs, so the pub just tapped keeps its place on screen.
  useLayoutEffect(() => {
    const held = tappedAt.current;
    tappedAt.current = null;
    const scroller = held?.button.closest(".planCreateOverlay");
    if (held && scroller) scroller.scrollTop += held.button.getBoundingClientRect().top - held.top;
  }, [stops]);

  function toggle(pub: PlanVenueOption, tapped?: HTMLElement) {
    tappedAt.current = tapped ? { button: tapped, top: tapped.getBoundingClientRect().top } : null;
    const stop = stops.find((item) => item.venueId === pub.id);
    if (stop) remove(stop.key);
    else choose(pub);
  }

  function suggest(route: PlanVenueOption[]) {
    // An accepted first pub stays first: the plan is saved against it.
    const held = lockedFirstVenueId && stops[0]?.venueId === lockedFirstVenueId ? stops[0] : null;
    const first = nextKey();
    const picks = route.filter((pub) => pub.id !== held?.venueId)
      .map((pub, index): DraftStop => ({ key: first + index, venueId: pub.id, venueName: pub.name, alternatives: [] }));
    const next = held ? [held, ...picks] : picks;
    onChange(next, `Route suggested: ${next.map((stop) => stop.venueName).join(", ")}.`);
    setReplacementKey(null);
  }

  function addNight(pubs: readonly PlanVenueOption[]) {
    const first = nextKey();
    onChange([...stops, ...pubs.map((pub, index): DraftStop => ({ key: first + index, venueId: pub.id, venueName: pub.name, alternatives: [] }))],
      `${pubs.map((pub) => pub.name).join(" and ")} added.`);
    trackEvent("plan_night_added");
    // The button goes away with its card, so focus moves to the route it filled.
    routeRef.current?.focus({ preventScroll: true });
  }

  const canAdd = stops.length < MAX_PLAN_STOP_COUNT || Boolean(replacement);
  const areaPicker = (
    <Fragment key="area">
      {areas?.length === 0 && areaCityId ? <p className="planOwnCrawl__dragHint">Search {CITIES[areaCityId].displayName} pubs by name.</p> : null}
      {areas ? (
        <PlanAreaStep areas={areas} pubs={offered} indexStatus={indexStatus} pricedCounts={areaPricedCounts} chosen={stops.map((stop) => stop.venueId)}
          selected={areaSlug ?? initialArea ?? null} initialArea={areaSlug === null ? initialArea : null} canAdd={canAdd} allowPintPrices={allowPintPrices}
          renderPicker={(area, options) => (
            <PlanPubPicker key={area.slug} area={area.name} pubs={options} venues={venues} measured={measured} train={train} stops={stops} perHead={perHead}
              canAdd={canAdd} allowPintPrices={allowPintPrices} firstLocked={Boolean(lockedFirstVenueId)}
              replacing={replacement?.venueName} onToggle={toggle} onRemove={remove} onReorder={reorder}
              onReview={() => {
                routeRef.current?.focus({ preventScroll: true });
                routeRef.current?.scrollIntoView({ block: "center" });
              }} />
          )}
          onSelect={setAreaSlug} onToggle={toggle} onSuggest={suggest} />
      ) : null}
    </Fragment>
  );
  const pubPicker = canAdd ? (
    <div key="finder" ref={finder} className="planOwnCrawl__finder">
      <PlanOwnCrawlSearch key={replacement?.key ?? "add"} pubs={offered} selected={selected}
        lastStop={last} indexStatus={indexStatus} onRetry={onRetry} onPick={choose}
        replacing={replacement?.venueName}
        onCancel={replacement ? () => setReplacementKey(null) : undefined} />
    </div>
  ) : <p className="planOwnCrawl__dragHint" role="status">{MAX_PLAN_STOP_COUNT} stops is the most. Remove one to add another.</p>;
  const route = stops.length > 0 ? (
    <fieldset key="route" ref={routeRef} tabIndex={-1} className="planComposer__stops">
      <legend>Stops</legend>
      {stops.length > 1 ? <p className="planOwnCrawl__dragHint">Drag to reorder.</p> : null}
      <PlanStopList stops={displayStops} ownCrawl heldVenueId={lockedFirstVenueId} removeDisabled={(_, index) => Boolean(lockedFirstVenueId && index === 0)} measured={measured} train={train} venues={venues} refreshKey={0} removable {...prices}
        onManualSwap={(key) => {
          setReplacementKey(key);
          requestAnimationFrame(focusFinder);
        }}
        onRemove={remove} onReorder={reorder} />
    </fieldset>
  ) : null;

  const hasLocalPubs = areas || (onlyPub && isNationalBaseVenueId(onlyPub.id));
  const nightAround = hasLocalPubs && nightPubs.length > 0 && !replacement ? (
    <PlanNightAround key="night" first={onlyPub!} pubs={nightPubs} allowPintPrices={allowPintPrices} zoneIndex={prices.zoneIndex} onAdd={addNight} />
  ) : null;

  return phone || (hasLocalPubs && arrivedWithPub) ? <>{route}{nightAround}{pubPicker}{areaPicker}</> : <>{pubPicker}{areaPicker}{route}{nightAround}</>;
}
