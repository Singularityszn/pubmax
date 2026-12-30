"use client";

import { useSyncExternalStore } from "react";

const change = "pubmax:landing-filters";

function subscribe(notify: () => void) {
  window.addEventListener("popstate", notify);
  window.addEventListener(change, notify);
  return () => {
    window.removeEventListener("popstate", notify);
    window.removeEventListener(change, notify);
  };
}

// Keep the static home page available before hydration. Both layouts share the same search.
export function useLandingFilters() {
  const search = useSyncExternalStore(subscribe, () => window.location.search, () => "");
  return new URLSearchParams(search);
}

export function setLandingFilters(values: Partial<Record<"drink" | "maxPence" | "compare", string | null>>) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(values)) {
    if (value === null) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  }
  if (url.href === window.location.href) return;
  window.history.pushState(null, "", url.pathname + url.search + url.hash);
  window.dispatchEvent(new Event(change));
}
