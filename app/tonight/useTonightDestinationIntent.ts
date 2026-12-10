"use client";

import { useSyncExternalStore } from "react";
import { useDestinationIntent } from "@/components/map/useDestinationIntent";
import { DESTINATION_INTENT_EVENT, destinationIntentFromSearch } from "@/lib/destinationIntent";
import { readMapChosenArea, subscribeMapChosenArea } from "@/lib/mapChosenArea";
import { getNightArea } from "@/lib/nightAreas";
import { isNightAreaSlug } from "@/lib/nightAreaSlugs";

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

export function useTonightDestinationIntent() {
  const destination = useDestinationIntent();
  const area = useSyncExternalStore(subscribe, readMapChosenArea, () => null);
  const search = useSyncExternalStore(subscribe, () => window.location.search, () => "");
  const fromUrl = destinationIntentFromSearch(search, (slug) => {
    const match = isNightAreaSlug(slug) ? getNightArea(slug) : null;
    return match ? { kind: "area", slug: match.slug, name: match.name, center: [match.centre.lng, match.centre.lat] } : null;
  });
  if (fromUrl) return fromUrl;
  if (!area) return destination;
  return area.kind === "near-me" || area.kind === "city"
    ? null
    : { kind: "area" as const, slug: area.slug, name: area.label, center: area.center };
}
