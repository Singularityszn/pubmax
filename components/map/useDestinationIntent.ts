"use client";

import { useMemo, useSyncExternalStore } from "react";
import { DESTINATION_INTENT_EVENT, destinationIntentFromSearch, readDestinationIntent } from "@/lib/destinationIntent";

import { getNightArea } from "@/lib/nightAreas";
import { isNightAreaSlug } from "@/lib/nightAreaSlugs";

function snapshot() {
  const fromUrl = destinationIntentFromSearch(window.location.search, (slug) => {
    const area = isNightAreaSlug(slug) ? getNightArea(slug) : null;
    return area ? { kind: "area", slug: area.slug, name: area.name, center: [area.centre.lng, area.centre.lat] } : null;
  });
  return JSON.stringify(fromUrl ?? readDestinationIntent());
}

function subscribe(listener: () => void) {
  window.addEventListener(DESTINATION_INTENT_EVENT, listener);
  window.addEventListener("storage", listener);
  window.addEventListener("popstate", listener);
  window.addEventListener("pubmax:device-identity-changed", listener);
  return () => {
    window.removeEventListener(DESTINATION_INTENT_EVENT, listener);
    window.removeEventListener("storage", listener);
    window.removeEventListener("popstate", listener);
    window.removeEventListener("pubmax:device-identity-changed", listener);
  };
}

export function useDestinationIntent() {
  const raw = useSyncExternalStore(subscribe, snapshot, () => "null");
  return useMemo(() => JSON.parse(raw) as ReturnType<typeof readDestinationIntent>, [raw]);
}
