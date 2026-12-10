"use client";

import { useState } from "react";
import { Chip } from "@/components/ui/chip";
import { CITIES } from "@/lib/cities";
import { writeMapChosenArea } from "@/lib/mapChosenArea";
import { getNightArea, nightAreasByCity } from "@/lib/nightAreas";
import { isNightAreaSlug } from "@/lib/nightAreaSlugs";
import { destinationIntentSearch, writeDestinationIntent, type DestinationIntent } from "@/lib/destinationIntent";
import type { TonightDestinationIntent } from "./useTonightDestinationIntent";

export default function TonightDestinationPicker({ destination }: { destination: TonightDestinationIntent | null }) {
  const [open, setOpen] = useState(false);
  function choose(intent: DestinationIntent | null) {
    window.history.replaceState(null, "", `${window.location.pathname}${destinationIntentSearch(window.location.search, intent)}${window.location.hash}`);
    if (intent?.kind === "area" && isNightAreaSlug(intent.slug)) {
      const area = getNightArea(intent.slug);
      writeMapChosenArea({ cityId: area.cityId, kind: "night-area", slug: area.slug, label: area.name, center: intent.center });
    }
    writeDestinationIntent(intent);
    setOpen(false);
  }
  return <div className="vibesDestination">
    <Chip variant="category" aria-expanded={open} aria-controls="vibes-destination-choices" onClick={() => setOpen(!open)}>
      {destination ? `Near ${destination.name}` : "Choose a destination"}
    </Chip>
    {open ? <div id="vibes-destination-choices" className="vibesDestinationChoices" aria-label="Destination areas">
      <Chip onClick={() => choose(null)}>Clear destination</Chip>
      {nightAreasByCity().map(({ cityId, areas }) => <section className="vibesDestinationCity" key={cityId} aria-labelledby={`vibes-city-${cityId}`}><h3 id={`vibes-city-${cityId}`}>{CITIES[cityId].displayName}</h3><div className="vibesDestinationAreaChoices">{areas.map((area) => <Chip key={area.slug} aria-pressed={destination?.kind === "area" && destination.slug === area.slug}
        onClick={() => choose({ kind: "area", slug: area.slug, name: area.name, center: [area.centre.lng, area.centre.lat] })}>{area.name}</Chip>)}</div></section>)}
    </div> : null}
  </div>;
}
