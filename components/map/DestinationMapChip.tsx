"use client";

import { ExploreFilter } from "@/components/mobile/ExploreMapDock";
import type { MapOverlay } from "@/lib/mobileShell";
import { useDestinationIntent } from "./useDestinationIntent";

export default function DestinationMapChip({ cityLabel, overlay, onOpen }: {
  cityLabel: string;
  overlay: MapOverlay;
  onOpen: (overlay: "area" | "choose-area") => void;
}) {
  const destination = useDestinationIntent();
  const target = destination ? "area" : "choose-area";
  const label = destination ? `Going to ${destination.name}` : cityLabel;
  return <ExploreFilter label={`${label}. Change destination`} expanded={overlay === target} onClick={() => onOpen(target)}>
    <span>{label}</span>
  </ExploreFilter>;
}
