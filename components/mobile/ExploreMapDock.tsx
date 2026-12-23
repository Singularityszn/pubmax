"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRight, LocateFixed, List, X } from "lucide-react";

import VenueDirectionsButton from "@/components/map/inspector/VenueDirectionsButton";
import { VENUE_ACCEPTANCE_STORAGE_ERROR } from "@/lib/venueAcceptance";
import { Button } from "@/components/ui/button";
import MapVenueThumbnail from "./MapVenueThumbnail";

export type ExplorePin = {
  name: string;
  latitude: number;
  longitude: number;
  isPub?: boolean;
  onPlan?: () => boolean;
  area?: string;
  id?: string;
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

function PinActions({ pin }: { pin: ExplorePin }) {
  const [failed, setFailed] = useState(false);
  const { onPlan } = pin;
  return (
    <div className="explorePinActions">
      <VenueDirectionsButton venue={pin} compact />
      {onPlan ? (
        <Button type="button" variant="secondary" shape="pill" onClick={() => setFailed(!onPlan())}>
          Plan a night
        </Button>
      ) : null}
      {failed ? <span role="alert">{VENUE_ACCEPTANCE_STORAGE_ERROR}</span> : null}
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
    const measure = () => {
      stage.style.setProperty("--explore-dock-height", `${Math.ceil(node.getBoundingClientRect().height)}px`);
      stage.style.setProperty("--explore-pin-height", `${Math.ceil(card.current?.getBoundingClientRect().height ?? 0)}px`);
      stage.style.setProperty("--explore-edge-height", `${Math.ceil(edge.current?.getBoundingClientRect().height ?? 0)}px`);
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
              <button type="button" className="explorePinClose" aria-label="Dismiss selected pub" onClick={onDismissPin}>
                <X size={20} aria-hidden="true" />
              </button>
              <PinActions pin={pin} key={pin.id ?? pin.name} />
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
        {!pin ? (
          <Button type="button" variant="secondary" shape="pill" className="exploreFindPubsDoor" aria-pressed={listOpen} onClick={onList}>
            <List size={18} aria-hidden="true" />
            {listOpen ? "Back to map" : "Find pubs"}
          </Button>
        ) : null}
      </section>
    </>
  );
}
