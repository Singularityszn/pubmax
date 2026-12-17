"use client";

import { useSyncExternalStore } from "react";
import { useDestinationIntent } from "@/components/map/useDestinationIntent";
import type { CityId } from "@/lib/cities";
import type { DestinationIntent } from "@/lib/destinationIntent";
import { DESTINATION_INTENT_EVENT, destinationIntentFromSearch } from "@/lib/destinationIntent";
import { readMapChosenArea, subscribeMapChosenArea } from "@/lib/mapChosenArea";
import { getNightArea } from "@/lib/nightAreas";
import { isNightAreaSlug } from "@/lib/nightAreaSlugs";
import { explicitPlanCity } from "@/lib/planDestinationCity";

export type TonightDestination = DestinationIntent | CityId;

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

export function useTonightDestinationIntent(initialSearch = ""): TonightDestination | null {
  const destination = useDestinationIntent();
  const area = useSyncExternalStore(subscribe, readMapChosenArea, () => null);
  const search = useSyncExternalStore(subscribe, () => window.location.search, () => initialSearch);
  const fromUrl = destinationIntentFromSearch(search, (slug) => {
    const match = isNightAreaSlug(slug) ? getNightArea(slug) : null;
    return match ? { kind: "area", slug: match.slug, name: match.name, center: [match.centre.lng, match.centre.lat] } : null;
  });
  if (fromUrl) return fromUrl;
  const cityId = explicitPlanCity(search);
  if (cityId) return cityId;
  if (!area) return destination;
  if (area.kind === "near-me") return null;
  if (area.kind === "city") return area.cityId;
  return { kind: "area", slug: area.slug, name: area.label, center: area.center };
}
