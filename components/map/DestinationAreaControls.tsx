"use client";

import Link from "next/link";
import dynamic from "next/dynamic";
import { useState } from "react";
import { Chip } from "@/components/ui/chip";
import { Button } from "@/components/ui/button";
import { DESTINATION_MOODS } from "@/lib/destinationRanking";
import { destinationPlanHref } from "@/lib/destinationPlan";
import type { DestinationIntent } from "@/lib/destinationIntent";
import type { Venue } from "@/lib/venues";
import { clearMapChosenArea } from "@/lib/mapChosenArea";

const SummonPicker = dynamic(() => import("./inspector/DestinationSummonPicker"), { ssr: false });

export function DestinationMoodControl({ visible, mood, onChange }: {
  visible: boolean;
  mood: (typeof DESTINATION_MOODS)[number];
  onChange: (mood: (typeof DESTINATION_MOODS)[number]) => void;
}) {
  if (!visible) return null;
  return <fieldset className="destinationMood"><legend>What kind of pub?</legend>
    {DESTINATION_MOODS.map((value) => <Chip key={value} aria-pressed={mood === value} onClick={() => onChange(value)}>
      {value === "balanced" ? "Best value" : value[0]!.toUpperCase() + value.slice(1)}
    </Chip>)}
  </fieldset>;
}

export default function DestinationAreaControls({ destination, rankedPubs, onChooseArea }: {
  destination: DestinationIntent | null;
  rankedPubs: Venue[];
  onChooseArea?: () => void;
}) {
  const [summon, setSummon] = useState(false);
  if (!destination) return null;
  return <div className="destinationActions">
    <Link<string> href={destinationPlanHref(destination)} className="areaSheetSeeAll">Plan around {destination.name}</Link>
    <Button type="button" variant="secondary" onClick={() => setSummon(true)}>Summon to {destination.name}</Button>
    {onChooseArea ? <Button type="button" variant="secondary" onClick={() => onChooseArea()}>Change destination</Button> : null}
    <button type="button" className="areaSheetSeeAll" onClick={() => clearMapChosenArea()}>Clear destination</button>
    {summon ? <SummonPicker destinationName={destination.name} rankedPubs={rankedPubs} onClose={() => setSummon(false)} /> : null}
  </div>;
}

export function DestinationReasons({ row }: { row: object }) {
  return "reasons" in row && Array.isArray(row.reasons) && row.reasons.length > 0
    ? <span className="areaSheetDistance">{row.reasons.join(" · ")}</span> : null;
}
