"use client";

import { useSyncExternalStore } from "react";
import { useDestinationIntent } from "@/components/map/useDestinationIntent";
import { CITIES, parseCityId, type CityId } from "@/lib/cities";
import type { DestinationIntent } from "@/lib/destinationIntent";
import { DESTINATION_INTENT_EVENT, destinationIntentFromSearch } from "@/lib/destinationIntent";
import { readMapChosenArea, subscribeMapChosenArea } from "@/lib/mapChosenArea";
import { getNightArea } from "@/lib/nightAreas";
import { isNightAreaSlug } from "@/lib/nightAreaSlugs";

export type TonightDestinationIntent = DestinationIntent | { kind: "city"; cityId: CityId; name: string; center: [number, number] };

function subscribe(listener: () => void) {
  const unsubscribe = subscribeMapChosenArea(listener);
  window.addEventListener(DESTINATION_INTENT_EVENT, listener);
  window.addEventListener("pubmax:device-identity-changed", listener);
  window.addEventListener("popstate", listener);
  return () => {
    unsubscribe();
    window.removeEventListener(DESTINATION_INTENT_EVENT, listener);
    window.removeEventListener("pubmax:device-identity-changed", listener);
    window.removeEventListener("popstate", listener);
  };
}

export function useTonightDestinationIntent(): TonightDestinationIntent | null {
  const destination = useDestinationIntent();
  const area = useSyncExternalStore(subscribe, readMapChosenArea, () => null);
  const search = useSyncExternalStore(subscribe, () => window.location.search, () => "");
  const fromUrl = destinationIntentFromSearch(search, (slug) => {
    const match = isNightAreaSlug(slug) ? getNightArea(slug) : null;
    return match ? { kind: "area", slug: match.slug, name: match.name, center: [match.centre.lng, match.centre.lat] } : null;
  });
  if (fromUrl) return fromUrl;
  const cityId = parseCityId(new URLSearchParams(search).get("city"));
  if (cityId) {
    const city = CITIES[cityId];
    return { kind: "city", cityId, name: city.displayName, center: city.mapView.center };
  }
  if (!area) return destination;
  if (area.kind === "near-me") return null;
  if (area.kind === "city") {
    const city = CITIES[area.cityId];
    return { kind: "city" as const, cityId: area.cityId, name: city.displayName, center: city.mapView.center };
  }
  return { kind: "area" as const, slug: area.slug, name: area.label, center: area.center };
}
