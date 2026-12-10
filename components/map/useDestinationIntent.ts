"use client";

import { useMemo, useSyncExternalStore } from "react";
import { DESTINATION_INTENT_EVENT, destinationIntentSearch, destinationIntentFromSearch, readDestinationIntent } from "@/lib/destinationIntent";

import { safeLocalStorage, safeStorageGet } from "@/lib/safeStorage";
import { getNightArea } from "@/lib/nightAreas";
import { isNightAreaSlug } from "@/lib/nightAreaSlugs";

function snapshot(fallbackToStored: boolean) {
  const fromUrl = destinationIntentFromSearch(window.location.search, (slug) => {
    const area = isNightAreaSlug(slug) ? getNightArea(slug) : null;
    return area ? { kind: "area", slug: area.slug, name: area.name, center: [area.centre.lng, area.centre.lat] } : null;
  });
  const mapPath = window.location.pathname.match(/^\/map(?:\/([^/]+))?\/?$/);
  const intent = fromUrl ?? (mapPath || !fallbackToStored ? null : readDestinationIntent());
  if (mapPath && intent?.kind === "area" && isNightAreaSlug(intent.slug) &&
      getNightArea(intent.slug).cityId !== (mapPath[1] ?? "london")) return "null";
  return JSON.stringify(intent);
}

function subscribe(listener: () => void) {
  let owner = safeStorageGet(safeLocalStorage(), "pubmax_account_owner");
  const identityChanged = () => {
    const nextOwner = safeStorageGet(safeLocalStorage(), "pubmax_account_owner");
    if (nextOwner === owner) { listener(); return; }
    owner = nextOwner;
    const params = new URLSearchParams(window.location.search);
    params.delete("area");
    window.history.replaceState(window.history.state, "", `${window.location.pathname}${destinationIntentSearch(params.toString(), null)}${window.location.hash}`);
    listener();
  };
  window.addEventListener(DESTINATION_INTENT_EVENT, listener);
  window.addEventListener("storage", listener);
  window.addEventListener("popstate", listener);
  window.addEventListener("pubmax:device-identity-changed", identityChanged);
  return () => {
    window.removeEventListener(DESTINATION_INTENT_EVENT, listener);
    window.removeEventListener("storage", listener);
    window.removeEventListener("popstate", listener);
    window.removeEventListener("pubmax:device-identity-changed", identityChanged);
  };
}

export function useDestinationIntent({ fallbackToStored = true }: { fallbackToStored?: boolean } = {}) {
  const raw = useSyncExternalStore(subscribe, () => snapshot(fallbackToStored), () => "null");
  return useMemo(() => JSON.parse(raw) as ReturnType<typeof readDestinationIntent>, [raw]);
}
