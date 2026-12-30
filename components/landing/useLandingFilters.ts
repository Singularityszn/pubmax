"use client";

import { useSyncExternalStore } from "react";

import { POUR_MIN_PENCE, type PourLane } from "@/lib/landingPourData";

export function laneLimit(lane: PourLane) {
  return Math.max(lane.defaultMaxPence, Math.ceil((lane.rows.at(-1)?.pricePence ?? 0) / 100) * 100);
}

export function readBudget(filters: URLSearchParams, lanes: readonly PourLane[]) {
  const value = filters.get("maxPence");
  if (!value || !/^\d+$/.test(value)) return null;
  const pence = Number(value);
  return pence >= POUR_MIN_PENCE && pence <= Math.max(...lanes.map(laneLimit)) && pence % 10 === 0
    ? pence : null;
}

const change = "pubmax:landing-filters";
let adjustmentUrl: string | null = null;

function subscribe(notify: () => void) {
  function navigate() {
    adjustmentUrl = null;
    notify();
  }
  window.addEventListener("popstate", navigate);
  window.addEventListener(change, notify);
  return () => {
    adjustmentUrl = null;
    window.removeEventListener("popstate", navigate);
    window.removeEventListener(change, notify);
  };
}

// Keep the static home page available before hydration. Both layouts share the same search.
export function useLandingFilters() {
  const search = useSyncExternalStore(subscribe, () => window.location.search, () => "");
  return new URLSearchParams(search);
}

export function setLandingFilters(
  values: Partial<Record<"drink" | "maxPence" | "compare", string | null>>,
  mode: "push" | "adjust" = "push",
) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(values)) {
    if (value === null) url.searchParams.delete(key);
    else url.searchParams.set(key, value);
  }
  if (mode === "push") adjustmentUrl = null;
  if (url.href === window.location.href) return;
  const path = url.pathname + url.search + url.hash;
  // Keep the shared URL one Back away while merging repeated 10p steps.
  if (mode === "adjust" && adjustmentUrl === window.location.href) window.history.replaceState(null, "", path);
  else window.history.pushState(null, "", path);
  if (mode === "adjust") adjustmentUrl = url.href;
  window.dispatchEvent(new Event(change));
}
