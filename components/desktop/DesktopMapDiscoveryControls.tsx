"use client";

import { useEffect, useRef } from "react";
import type * as maplibregl from "maplibre-gl";

import PintRoulette from "@/components/map/pintRoulette/PintRoulette";
import TwentyBuysChip from "@/components/map/twentyBuys/TwentyBuysChip";
import type { DrinkCategory } from "@/lib/drinks";
import type { Venue } from "@/lib/venues";

export default function DesktopMapDiscoveryControls({
  map,
  venues,
  drink,
  onOpen,
}: {
  map: maplibregl.Map | null;
  venues: readonly Venue[];
  drink: DrinkCategory;
  onOpen: (venueId: string) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const canvas = map?.getCanvas();
    if (!canvas) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== "Space" || event.repeat || document.activeElement !== canvas) return;
      const target = event.target;
      if (target instanceof Element && target.closest("input, textarea, button, select, [contenteditable='true']")) return;
      const button = rootRef.current?.querySelector<HTMLButtonElement>(".pintRouletteDice");
      if (!button) return;
      event.preventDefault();
      button.click();
    };
    canvas.addEventListener("keydown", onKeyDown);
    return () => canvas.removeEventListener("keydown", onKeyDown);
  }, [map]);

  return (
    <div ref={rootRef} className="desktopMapDiscoveryControls" role="group" aria-label="Pub discovery">
      <TwentyBuysChip drink={drink} />
      {map ? <PintRoulette map={map} venues={venues} onOpen={onOpen} presentation="dialog" /> : null}
    </div>
  );
}
