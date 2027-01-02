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

import type { UkPlaceMapArrival } from "@/lib/ukPlaceMapArrival";

export type TonightDestination = DestinationIntent | CityId | (UkPlaceMapArrival & { kind: "place"; center: [number, number] });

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

export function useTonightDestinationIntent(
  initial: { place?: UkPlaceMapArrival | null; city?: string | null; to?: string | null } = {},
): TonightDestination | null {
  const destination = useDestinationIntent();
  const area = useSyncExternalStore(subscribe, readMapChosenArea, () => null);
  const search = useSyncExternalStore(subscribe, () => window.location.search, () => {
    const params = new URLSearchParams();
    if (initial.place) params.set("place", initial.place.name);
    if (initial.city) params.set("city", initial.city);
    if (initial.to) params.set("to", initial.to);
    return params.toString();
  });
  const fromUrl = destinationIntentFromSearch(search, (slug) => {
    const match = isNightAreaSlug(slug) ? getNightArea(slug) : null;
    return match ? { kind: "area", slug: match.slug, name: match.name, center: [match.centre.lng, match.centre.lat] } : null;
  });
  if (fromUrl) return fromUrl;
  const cityId = explicitPlanCity(search);
  if (cityId) return cityId;
  const place = initial.place;
  if (place && new URLSearchParams(search).has("place")) return { ...place, kind: "place", center: [place.lng, place.lat] };
  if (!area) return destination;
  if (area.kind === "near-me") return null;
  if (area.kind === "city") return area.cityId;
  return { kind: "area", slug: area.slug, name: area.label, center: area.center };
}
