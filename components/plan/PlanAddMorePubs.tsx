"use client";

import { ICON_SIZE } from "@/lib/iconScale";
import { Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { SearchField } from "@/components/ui/search-field";
import { currencyForVenueId, formatMoneyPence } from "@/lib/formatGbp";
import { addMorePubsList, planLongRouteNote, routeWalkMinutes, type AddMorePubsRow } from "@/lib/planAddMorePubs";
import type { MeasuredLegMinutes, RouteViewStop } from "@/lib/planRouteView";
import type { PlanVenueOption } from "@/lib/planVenueOptions";

import "./planAddMorePubs.css";

/**
 * The builder's Add more pubs list: every pub not on the route, nearest to the
 * last stop first, with a search. A pub over a 30 minute walk sits under its
 * own dimmed divider. The list scrolls in place, so an add keeps the reader's
 * position in it.
 */
export default function PlanAddMorePubs({ stops, venueById, pubs, measured, canAdd, allowPintPrices, startInput, onAdd, onAddByHand }: {
  stops: readonly RouteViewStop[];
  venueById: ReadonlyMap<string, PlanVenueOption>;
  pubs: readonly PlanVenueOption[];
  measured: MeasuredLegMinutes;
  canAdd: boolean;
  allowPintPrices: boolean;
  startInput?: string;
  onAdd: (venue: PlanVenueOption) => void;
  /** A blank stop with its own pub finder, for a pub the list does not show. */
  onAddByHand?: () => void;
}) {
  const walkMinutes = routeWalkMinutes(stops, (stop) => venueById.get(stop.venueId), measured);
  const note = startInput && walkMinutes !== null
    ? planLongRouteNote({ walkMinutes, stopCount: stops.length, startInput })
    : null;
  return (
    <>
      {note ? <p className="planAddMore__note" role="note">{note}</p> : null}
      <AddMorePubsPanel
        pubs={pubs}
        chosen={new Set(stops.map((stop) => stop.venueId))}
        lastStop={venueById.get(stops.at(-1)?.venueId ?? "")}
        stopCount={stops.length}
        walkMinutes={walkMinutes}
        canAdd={canAdd}
        allowPintPrices={allowPintPrices}
        onAdd={onAdd}
        onAddByHand={onAddByHand}
      />
    </>
  );
}

function AddMorePubsPanel({
  pubs,
  chosen,
  lastStop,
  stopCount,
  walkMinutes,
  canAdd,
  allowPintPrices,
  onAdd,
  onAddByHand,
}: {
  pubs: readonly PlanVenueOption[];
  chosen: ReadonlySet<string>;
  lastStop: PlanVenueOption | undefined;
  stopCount: number;
  walkMinutes: number | null;
  canAdd: boolean;
  allowPintPrices: boolean;
  onAdd: (pub: PlanVenueOption) => void;
  onAddByHand?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const listRef = useRef<HTMLDivElement | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  // The list opens low on the screen, under the sticky Lock it in bar. Bring it to the top so its rows show.
  useEffect(() => {
    if (open) sectionRef.current?.scrollIntoView?.({ block: "start" });
  }, [open]);
  if (!open) {
    return (
      <Button type="button" variant="secondary" shape="pill" className="planAddMore__open" onClick={() => setOpen(true)}>
        <Plus size={ICON_SIZE.inline} aria-hidden="true" />
        Add more pubs
      </Button>
    );
  }
  const list = addMorePubsList(pubs, lastStop, chosen, query);
  const add = (row: AddMorePubsRow<PlanVenueOption>, index: number) => {
    const buttons = listRef.current?.querySelectorAll<HTMLButtonElement>("[data-add-pub]");
    const next = buttons?.[index + 1]?.dataset.addPub ?? buttons?.[index - 1]?.dataset.addPub;
    onAdd(row.pub);
    requestAnimationFrame(() => {
      if (next) listRef.current?.querySelector<HTMLButtonElement>(`[data-add-pub="${CSS.escape(next)}"]`)?.focus();
    });
  };
  const rows = [...list.near, ...list.far];
  const summary = [
    stopCount === 1 ? "1 stop" : `${stopCount} stops`,
    walkMinutes !== null && stopCount > 1 ? `about ${walkMinutes} min walk` : null,
    lastStop ? `nearest to ${lastStop.name} first` : null,
  ].filter(Boolean).join(" · ");
  const row = (item: AddMorePubsRow<PlanVenueOption>, index: number) => {
    const price = allowPintPrices ? item.pub.listedPint?.pence ?? null : null;
    return (
      <li key={item.pub.id} className="planAddMore__row">
        <span className="planAddMore__name">
          <strong>{item.pub.name}</strong>
          <small>{[item.pub.locality ?? item.pub.borough, item.walkMinutes === null ? null : `${item.walkMinutes} min walk`].filter(Boolean).join(" · ")}</small>
        </span>
        <span className="planAddMore__price" data-priced={price !== null ? "true" : undefined}>
          {price !== null ? formatMoneyPence(price, currencyForVenueId(item.pub.id)) : "No price yet"}
        </span>
        <Chip data-add-pub={item.pub.id} disabled={!canAdd} aria-label={`Add ${item.pub.name}`} onClick={() => add(item, index)}>
          Add
        </Chip>
      </li>
    );
  };

  return (
    <section ref={sectionRef} className="planAddMore" aria-labelledby="plan-add-more-title">
      <div className="planAddMore__head">
        <span>
          <strong id="plan-add-more-title">Add more pubs</strong>
          <small role="status">{canAdd ? summary : `${summary}. A plan holds ${stopCount} stops at most.`}</small>
        </span>
        <Button type="button" variant="secondary" shape="pill" onClick={() => { setOpen(false); setQuery(""); }}>Done</Button>
      </div>
      <SearchField value={query} onChange={setQuery} label="Search a pub or area" placeholder="Search a pub or area" autoComplete="off" enterKeyHint="search" onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} />
      <div ref={listRef} className="planAddMore__list">
        {rows.length === 0 ? <p className="planAddMore__none">{query ? "No pubs match that search." : lastStop ? "No pubs to add near here." : "Search for a pub to start."}</p> : null}
        {list.near.length > 0 ? <ul>{list.near.map((item, index) => row(item, index))}</ul> : null}
        {list.far.length > 0 ? (
          <>
            <p className="planAddMore__far">Over 30 min walk</p>
            <ul data-far="true">{list.far.map((item, index) => row(item, list.near.length + index))}</ul>
          </>
        ) : null}
      </div>
      {onAddByHand ? (
        <button className="planComposer__add planStops__add" type="button" disabled={!canAdd} onClick={onAddByHand}>
          Add another stop
        </button>
      ) : null}
    </section>
  );
}
