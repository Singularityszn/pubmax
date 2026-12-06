"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { ChevronDown, ChevronRight, LocateFixed, Search, X } from "lucide-react";

export type ExplorePin = {
  name: string;
  area?: string;
  price?: string;
  open: () => void;
};

export function ExploreFilter({
  children,
  onClick,
  expanded,
  label,
}: {
  children: ReactNode;
  onClick: () => void;
  expanded: boolean;
  label?: string;
}) {
  return (
    <button type="button" className="exploreFilter" aria-expanded={expanded} aria-label={label} onClick={onClick}>
      {children}
      <ChevronDown size={14} aria-hidden="true" />
    </button>
  );
}

export default function ExploreMapDock({
  searchLabel,
  searchOpen,
  onSearch,
  onClear,
  locate,
  onLocate,
  pin,
  onDismissPin,
  notice,
  rest,
  action,
  children,
}: {
  searchLabel: string;
  searchOpen: boolean;
  onSearch: () => void;
  onClear?: () => void;
  locate: { label: string; disabled?: boolean; pressed?: boolean };
  onLocate: () => void;
  pin?: ExplorePin;
  onDismissPin: () => void;
  notice?: ReactNode;
  /** The resting bottom card, in the pin card's berth while no pin is chosen. */
  rest?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  const hasRest = Boolean(rest);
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
  }, [pin?.name, searchOpen, hasRest]);

  return (
    <>
      {!searchOpen ? (
        <div className="exploreMapEdge" ref={edge}>
          {pin ? (
            <div className="explorePinCard" ref={card}>
              <button type="button" className="explorePinOpen" onClick={pin.open}>
                <span>
                  <strong>{pin.name}</strong>
                  {pin.area ? <small>{pin.area}</small> : null}
                </span>
                {pin.price ? <span className="explorePinPrice">{pin.price}</span> : null}
                <ChevronRight size={16} aria-hidden="true" />
              </button>
              <button type="button" className="explorePinClose" aria-label="Dismiss selected pub" onClick={onDismissPin}>
                <X size={16} aria-hidden="true" />
              </button>
            </div>
          ) : rest ? <div className="exploreRestCard" ref={card}>{rest}</div> : null}
          <button type="button" className="mobileMapLocateFab" aria-label={locate.label}
            aria-pressed={locate.pressed} disabled={locate.disabled} onClick={onLocate}>
            <LocateFixed size={20} aria-hidden="true" />
          </button>
        </div>
      ) : null}
      <section ref={dock} className="exploreMapDock" aria-label="Explore controls" hidden={searchOpen}>
        <div className="exploreMapNotice">{notice}</div>
        <div className="exploreMapSearch">
          <button type="button" className="exploreMapSearchTrigger" aria-expanded={searchOpen} onClick={onSearch}>
            <Search size={20} aria-hidden="true" />
            <span>{searchLabel}</span>
            <span className="sr-only">, search the map</span>
          </button>
          {onClear ? (
            <button type="button" className="exploreMapClear" aria-label="Clear pub search" onClick={onClear}>
              <X size={16} aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <div className="exploreMapFilterRow">
          <div className="exploreMapFilters" aria-label="Map filters">{children}</div>
          {action}
        </div>
      </section>
    </>
  );
}
