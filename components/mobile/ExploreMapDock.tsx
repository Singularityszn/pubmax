"use client";

import { Suspense, useLayoutEffect, useRef, type ReactNode } from "react";
import { ICON_SIZE } from "@/lib/iconScale";
import { ChevronRight, LocateFixed, List, X } from "lucide-react";

import VenueDirectionsButton from "@/components/map/inspector/VenueDirectionsButton";
import MapPlanAction from "@/components/map/MapPlanAction";
import { Button } from "@/components/ui/button";
import { lazyPanel, PARENT_SUSPENSE } from "@/components/map/lazyPanel";
import type { MapCompare } from "./MapCompareShelf";
import MapVenueThumbnail from "./MapVenueThumbnail";

// Drawn after the first pins, so it stays out of the map's first chunk group.
const MapCompareShelf = lazyPanel(() => import("./MapCompareShelf"), ({ fallback }) => fallback, PARENT_SUSPENSE);

export type ExplorePin = {
  name: string;
  latitude: number;
  longitude: number;
  isPub?: boolean;
  linkedId?: string;
  onPlan?: () => boolean;
  area?: string;
  id?: string;
  /** The id of a base-layer pin, which carries no curated `id`. */
  baseId?: string;
  price?: string;
  open: () => void;
};

export function ExploreFilter({
  children,
  onClick,
  expanded,
  pressed,
  label,
}: {
  children: ReactNode;
  onClick: () => void;
  expanded: boolean;
  pressed?: boolean;
  label?: string;
}) {
  return (
    <button type="button" className="exploreFilter" aria-expanded={expanded} aria-pressed={pressed} aria-label={label} onClick={onClick}>
      {children}
    </button>
  );
}

function PinActions({ pin, onDismissPin }: { pin: ExplorePin; onDismissPin: () => void }) {
  const { onPlan } = pin;
  return (
    <div className="explorePinActions">
      <VenueDirectionsButton venue={{ ...pin, id: pin.id ?? pin.baseId }} compact onStart={onDismissPin} />
      {onPlan ? <MapPlanAction pin linkedId={pin.linkedId} onPlan={onPlan} /> : null}
    </div>
  );
}

/**
 * The foot and edge of the phone map: pub discovery, the selected pub card,
 * and Near me. Search and the chips live in MapTopBar.tsx.
 */
export default function ExploreMapDock({
  searchOpen,
  locate,
  onLocate,
  listOpen,
  onList,
  compare,
  pin,
  onDismissPin,
  notice,
  rouletteControl,
}: {
  searchOpen: boolean;
  locate: { label: string; disabled?: boolean; pressed?: boolean };
  onLocate: () => void;
  listOpen: boolean;
  onList: () => void;
  compare?: MapCompare | null;
  pin?: ExplorePin;
  onDismissPin: () => void;
  notice?: ReactNode;
  /** Pint Roulette sits beside Locate on the resting map and above a selected pub card. */
  rouletteControl?: ReactNode;
}) {
  const dock = useRef<HTMLElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const edge = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = dock.current;
    const stage = node?.closest<HTMLElement>(".mapStage");
    if (!node || !stage || typeof ResizeObserver === "undefined") return;
    const height = (element: HTMLElement | null) => `${Math.ceil(element?.getBoundingClientRect().height ?? 0)}px`;
    const measure = () => {
      // Read all three before the first write: a write between them makes the next read lay the page out again.
      const heights = { dock: height(node), pin: height(card.current), edge: height(edge.current) };
      stage.style.setProperty("--explore-dock-height", heights.dock);
      stage.style.setProperty("--explore-pin-height", heights.pin);
      stage.style.setProperty("--explore-edge-height", heights.edge);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    if (card.current) observer.observe(card.current);
    if (edge.current) observer.observe(edge.current);
    return () => {
      observer.disconnect();
      stage.style.removeProperty("--explore-dock-height");
      stage.style.removeProperty("--explore-pin-height");
      stage.style.removeProperty("--explore-edge-height");
    };
  }, [pin?.name, searchOpen]);

  const listDoor = (
    <Button type="button" variant="secondary" shape="pill" className="exploreFindPubsDoor" aria-pressed={listOpen} onClick={onList}>
      <List size={ICON_SIZE.inline} aria-hidden="true" />
      {listOpen ? "Back to map" : "Find pubs"}
    </Button>
  );

  return (
    <>
      {!searchOpen ? (
        <div className="exploreMapEdge" ref={edge}>
          {pin ? (
            <div className="explorePinCard" data-map-pin-preview ref={card} role="group" aria-label="Selected pub">
              <button type="button" className="explorePinOpen" onClick={() => { onDismissPin(); pin.open(); }}>
                <MapVenueThumbnail venueId={pin.id} name={pin.name} />
                <span className="explorePinInfo">
                  <strong>{pin.name}</strong>
                  {pin.area ? <small>{pin.area}</small> : null}
                </span>
                {pin.price ? <span className="explorePinPrice">{pin.price}</span> : null}
                <ChevronRight size={16} aria-hidden="true" />
              </button>
              <button type="button" className="explorePinClose" aria-label="Close pub" onClick={onDismissPin}>
                <X size={20} aria-hidden="true" />
              </button>
              <PinActions pin={pin} onDismissPin={onDismissPin} key={pin.id ?? pin.linkedId ?? pin.name} />
            </div>
          ) : null}
          <div className="exploreMapEdgeActions">
            {rouletteControl}
            <button type="button" className="mobileMapLocateFab" aria-label={locate.label}
              aria-pressed={locate.pressed} disabled={locate.disabled} onClick={onLocate}>
              <LocateFixed size={20} aria-hidden="true" />
            </button>
          </div>
        </div>
      ) : null}
      <section ref={dock} className="exploreMapDock" aria-label="Explore controls" hidden={searchOpen}>
        <div className="exploreMapNotice">{notice}</div>
        {pin ? null : compare && !listOpen ? (
          <Suspense fallback={listDoor}><MapCompareShelf compare={compare} onList={onList} fallback={listDoor} /></Suspense>
        ) : listDoor}
      </section>
    </>
  );
}
