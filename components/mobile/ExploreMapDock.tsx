"use client";

import { useLayoutEffect, useRef, type ReactNode } from "react";
import { ChevronRight, LocateFixed, Route, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import type { PlanDoor } from "@/lib/planActivationPill";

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

/**
 * The foot of the phone map: the selected pub's card, Near me, and the dock's
 * one notice. Search and the chips live in the top bar (MapTopBar.tsx).
 */
export default function ExploreMapDock({
  searchOpen,
  locate,
  onLocate,
  pin,
  onDismissPin,
  notice,
  rouletteControl,
  plan,
}: {
  searchOpen: boolean;
  locate: { label: string; disabled?: boolean; pressed?: boolean };
  onLocate: () => void;
  pin?: ExplorePin;
  onDismissPin: () => void;
  notice?: ReactNode;
  /** Pint Roulette sits beside Locate on the resting map and above a selected pub card. */
  rouletteControl?: ReactNode;
  /** The coral "Plan a pub crawl" door, the foot's one primary action. */
  plan?: PlanDoor;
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
        {plan ? (
          <Button type="button" size="large" shape="pill" className="explorePlanDoor" aria-label={plan.label} onClick={plan.open}>
            <span className="explorePlanRoundel" aria-hidden="true">
              <Route size={17} aria-hidden="true" />
            </span>
            {plan.text}
          </Button>
        ) : null}
      </section>
    </>
  );
}
