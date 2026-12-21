"use client";

import { MapPin } from "lucide-react";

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
  return <ExploreFilter label={destination ? `${label}. Change destination` : `Map area: ${cityLabel}. Change city`} expanded={overlay === target} onClick={() => onOpen(target)}>
    <MapPin size={16} aria-hidden="true" />
    <span>{label}</span>
  </ExploreFilter>;
}
