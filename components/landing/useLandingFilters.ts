"use client";

import { useSyncExternalStore } from "react";

import { countPourPubs, POUR_MIN_PENCE, type PourLane } from "@/lib/landingPourData";

/** The top of the scale: what nearly every pub charges or less, so one dear glass cannot stretch it. */
export function laneLimit(lane: PourLane) {
  const total = countPourPubs(lane.priceHistogram, Infinity);
  const usual = Object.keys(lane.priceHistogram).map(Number).sort((a, b) => a - b)
    .find((price) => countPourPubs(lane.priceHistogram, price) >= total * 0.95) ?? 0;
  return Math.max(lane.defaultMaxPence, Math.ceil(usual / 100) * 100);
}

export function readBudget(filters: URLSearchParams, lanes: readonly PourLane[]) {
  const value = filters.get("maxPence");
  if (!value || !/^\d+$/.test(value)) return null;
  const pence = Number(value);
  return pence >= POUR_MIN_PENCE && pence <= Math.max(...lanes.map(laneLimit)) && pence % 10 === 0
    ? pence : null;
}

export const LANDING_FILTERS_CHANGED = "pubmax:landing-filters";
let adjustmentUrl: string | null = null;

function subscribe(notify: () => void) {
  function navigate() {
    adjustmentUrl = null;
    notify();
  }
  window.addEventListener("popstate", navigate);
  window.addEventListener(LANDING_FILTERS_CHANGED, notify);
  return () => {
    adjustmentUrl = null;
    window.removeEventListener("popstate", navigate);
    window.removeEventListener(LANDING_FILTERS_CHANGED, notify);
  };
}

// Keep the static home page available before hydration. Both layouts share the same search.
export function useLandingFilters() {
  const search = useSyncExternalStore(subscribe, () => window.location.search, () => "");
  return new URLSearchParams(search);
}

export function setLandingFilters(
  values: Partial<Record<"drink" | "maxPence", string | null>>,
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
  // Keep the page before one Back away while somebody tries drinks and budgets.
  if (mode === "adjust" && adjustmentUrl === window.location.href) window.history.replaceState(null, "", path);
  else window.history.pushState(null, "", path);
  if (mode === "adjust") adjustmentUrl = url.href;
  window.dispatchEvent(new Event(LANDING_FILTERS_CHANGED));
}

/** Changes the drink. A budget above the new drink's scale comes down with it, so a copied link keeps the amount on screen. */
export function pickLandingDrink(lane: PourLane, lanes: readonly PourLane[]) {
  const top = laneLimit(lane);
  const budget = readBudget(new URLSearchParams(window.location.search), lanes) ?? 0;
  setLandingFilters({ drink: lane.id === "beer" ? null : lane.id, ...(budget > top ? { maxPence: String(top) } : {}) }, "adjust");
}
