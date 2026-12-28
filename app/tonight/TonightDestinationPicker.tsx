"use client";

import { useState } from "react";
import { Chip } from "@/components/ui/chip";
import { CITIES, parseCityId } from "@/lib/cities";
import { clearMapChosenArea, readMapChosenArea, writeMapChosenArea } from "@/lib/mapChosenArea";
import { getNightArea, nightAreasByCity } from "@/lib/nightAreas";
import { isNightAreaSlug } from "@/lib/nightAreaSlugs";
import { destinationIntentSearch, writeDestinationIntent, type DestinationIntent } from "@/lib/destinationIntent";
import type { TonightDestination } from "./useTonightDestinationIntent";
import { replacePlanCityInLocation } from "@/lib/planDestinationCity";

export default function TonightDestinationPicker({ destination }: { destination: TonightDestination | null }) {
  const [open, setOpen] = useState(false);
  const areaDestination = destination && typeof destination !== "string" ? destination : null;
  const destinationName = typeof destination === "string" ? CITIES[destination].displayName : areaDestination?.name;
  function choose(intent: DestinationIntent | null) {
    const explicitCity = parseCityId(new URLSearchParams(window.location.search).get("city"));
    const mapArea = readMapChosenArea();
    if (!intent && explicitCity && mapArea && mapArea.cityId !== explicitCity) clearMapChosenArea();
    replacePlanCityInLocation(null);
    const url = new URL(window.location.href);
    for (const key of ["place", "lat", "lng", "offerArea"]) url.searchParams.delete(key);
    window.history.replaceState(null, "", url.pathname + destinationIntentSearch(url.search, intent) + url.hash);
    if (intent?.kind === "area" && isNightAreaSlug(intent.slug)) {
      const area = getNightArea(intent.slug);
      writeMapChosenArea({ cityId: area.cityId, kind: "night-area", slug: area.slug, label: area.name, center: intent.center });
    }
    writeDestinationIntent(intent);
    setOpen(false);
  }
  return <div className="vibesDestination">
    <Chip variant="category" aria-expanded={open} aria-controls="vibes-destination-choices" onClick={() => setOpen(!open)}>
      {destinationName ? `Near ${destinationName}` : "Choose a destination"}
    </Chip>
    {open ? <div id="vibes-destination-choices" className="vibesDestinationChoices" aria-label="Destination areas">
      <Chip onClick={() => choose(null)}>Clear destination</Chip>
      {nightAreasByCity().map(({ cityId, areas }) => <section className="vibesDestinationCity" key={cityId} aria-labelledby={`vibes-city-${cityId}`}><h3 id={`vibes-city-${cityId}`}>{CITIES[cityId].displayName}</h3><div className="vibesDestinationAreaChoices">{areas.map((area) => <Chip key={area.slug} aria-pressed={areaDestination?.kind === "area" && areaDestination.slug === area.slug}
        onClick={() => choose({ kind: "area", slug: area.slug, name: area.name, center: [area.centre.lng, area.centre.lat] })}>{area.name}</Chip>)}</div></section>)}
    </div> : null}
  </div>;
}
