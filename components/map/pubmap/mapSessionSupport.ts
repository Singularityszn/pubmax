"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { MOBILE_MEDIA_QUERY } from "@/lib/breakpoints";
import { readCanonicalSaved } from "@/lib/savedPubs";
import { clearMapLogIntentSearch, hasMapLogIntent, mapLogIntentPrice } from "@/lib/mapLogIntent";
import { drinkLensPriceNoun, NO_ALCOHOL_LENS_PRICE_NOUN, type MapExperienceLens as MapExperienceLensValue } from "@/lib/mapExperienceLens";
import { type DrinkCategory } from "@/lib/drinks";
import { type MapSurfaceState } from "@/components/map/pubmap/useMapSurfaceNavigation";
import { currentSurface } from "@/lib/surfaceStack";
import { readMapSurfaceHistory } from "@/lib/mapSurfaceHistory";
import { reactiveLogIntentActive } from "@/lib/pubMap";

export const loadMobileMapShell = () => import("@/components/mobile/MobileMapShell");

// Mobile venue-detail bottom sheet: the drag gesture + snap→px math live in
// useSheetDrag (components/map/useSheetDrag.ts). PubMap only owns WHICH snap is
// default on a fresh pick and renders the sheet chrome.

// Read this device's saved venue ids for the "Saved only" filter.
// readCanonicalSaved() owns alias resolution.
export function readSavedVenueIds(): Promise<Set<string>> {
  return readCanonicalSaved().then((saved) => new Set(saved.map((entry) => entry.venueId)));
}

// SSR-safe read of the current URL query. Kept in one place so the several
// param probes below can't drift on the SSR ("") fallback.
export function currentSearch(): string {
  return typeof window === "undefined" ? "" : window.location.search;
}

// Clear either price-entry intent from the current history entry. Repeating
// this after popstate also clears an older entry carrying a dismissed intent.
function dropLogParamFromUrl(): void {
  if (typeof window === "undefined") return;
  if (
    !hasMapLogIntent(window.location.search) &&
    new URLSearchParams(window.location.search).get("contribute") !== "price"
  ) return;
  const query = clearMapLogIntentSearch(window.location.search);
  const state = { ...window.history.state };
  // Next treats __NA as its own write and skips notifying useSearchParams.
  // Its native-history adapter restores the marker after publishing our URL.
  delete state.__NA;
  window.history.replaceState(
    state,
    "",
    `${window.location.pathname}${query ? `?${query}` : ""}${window.location.hash}`,
  );
}

/** Whether a history entry holds the "Choose a pub" picker of a price request. */
function holdsPricePicker(state: unknown): boolean {
  const held = readMapSurfaceHistory<MapSurfaceState>(state);
  const top = held ? currentSurface(held) : null;
  return top?.id === "moment" && top.state?.pricePicker === true;
}

function dropLogParamUnlessPricePicker(event: PopStateEvent): void {
  if (!holdsPricePicker(event.state)) dropLogParamFromUrl();
}

export function useMapLogRequest(searchParams: ReturnType<typeof useSearchParams>) {
  const [logIntentFallbackVisible, setLogIntentFallbackVisible] = useState(false);
  // Dismiss the current request while Next's native-history adapter publishes
  // its cleared URL. A later contribution request re-arms the picker.
  const logIntentSearch = searchParams.toString();
  const [logIntentDismissal, setLogIntentDismissal] = useState({
    search: logIntentSearch,
    cleared: false,
  });
  if (logIntentDismissal.search !== logIntentSearch) {
    setLogIntentDismissal({
      search: logIntentSearch,
      cleared: logIntentDismissal.cleared &&
        !hasMapLogIntent(searchParams) && searchParams.get("contribute") !== "price",
    });
  }
  const logIntentCleared = logIntentDismissal.cleared;
  const clearLogIntent = useCallback(() => {
    setLogIntentFallbackVisible(false);
    setLogIntentDismissal((current) => ({ ...current, cleared: true }));
    dropLogParamFromUrl();
  }, []);

  const hasReactiveLogIntent = reactiveLogIntentActive(
    hasMapLogIntent(searchParams),
    logIntentCleared,
  );
  // The draft price passed to usePintDrops expires with its request.
  const logIntentPrice = hasReactiveLogIntent
    ? mapLogIntentPrice(searchParams)
    : null;
  useEffect(() => {
    if (!logIntentCleared) return;
    dropLogParamFromUrl();
  });
  useEffect(() => {
    if (!logIntentCleared || typeof window === "undefined") return;
    window.addEventListener("popstate", dropLogParamUnlessPricePicker);
    return () => window.removeEventListener("popstate", dropLogParamUnlessPricePicker);
  }, [logIntentCleared]);
  // Back to the picker a price request was made from puts that request back.
  const restoreLogIntent = useCallback(() => {
    setLogIntentDismissal((current) => (current.cleared ? { ...current, cleared: false } : current));
  }, []);
  const hasCategoryPriceIntent =
    searchParams.get("contribute") === "price" && !logIntentCleared;
  return {
    logIntentFallbackVisible,
    setLogIntentFallbackVisible,
    clearLogIntent,
    restoreLogIntent,
    logIntentPrice,
    hasReactiveLogIntent,
    hasCategoryPriceIntent,
  };
}

// hasCrawlArrivalParams (pure §4.5 deep-link probe) now lives in @/lib/pubMap.

export function isMobileViewport(): boolean {
  return typeof window !== "undefined" && window.matchMedia(MOBILE_MEDIA_QUERY).matches;
}

export function subscribeMobileViewport(onChange: () => void): () => void {
  const query = window.matchMedia(MOBILE_MEDIA_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

export function mobileViewportSnapshot(): boolean {
  return isMobileViewport();
}

// The desktop right-rail lives at >=1024, matching the feed/tonight rails (the
// 640 phone split is a separate threshold). Its own matchMedia so the rail
// mounts only when actually shown — no phantom conditions/area fetches below it.
const DESKTOP_RAIL_MEDIA_QUERY = "(min-width: 1024px)";

// Shard coverage is recomputed after every shard settles, so the held set is
// replaced only when its membership really moved.
export function sameSlugSet(
  held: ReadonlySet<string> | null,
  next: ReadonlySet<string>,
): boolean {
  if (!held || held.size !== next.size) return false;
  for (const slug of next) {
    if (!held.has(slug)) return false;
  }
  return true;
}
export function subscribeDesktopRailViewport(onChange: () => void): () => void {
  const query = window.matchMedia(DESKTOP_RAIL_MEDIA_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}
export function desktopRailViewportSnapshot(): boolean {
  return typeof window !== "undefined" && window.matchMedia(DESKTOP_RAIL_MEDIA_QUERY).matches;
}

// VenueDetailStatus, detailStatusFor and venueUpdateKey (all pure) now live in
// @/lib/pubMap.

export type UserLocation = {
  lat: number;
  lng: number;
};

export const LOCATION_FIRST_ZOOM = 15;

/**
 * The name a lens SENTENCE wants.
 *
 * Not the same answer as its heading: the no-alcohol lens is titled with a
 * negative, and "no no-alcohol price logged" hides the one fact that is about
 * the pub. It lives here rather than in lib/pubMap.ts because
 * __tests__/mapExperienceLensUi.test.ts pins `drinkLensPriceNoun(mapDrinkLensCategory)`
 * to this file.
 */
export function activeLensNounFor(
  mapDrinkLensCategory: DrinkCategory | null,
  experienceLens: MapExperienceLensValue,
): string | null {
  return mapDrinkLensCategory
    ? drinkLensPriceNoun(mapDrinkLensCategory)
    : experienceLens === "no-alcohol"
      ? NO_ALCOHOL_LENS_PRICE_NOUN
      : experienceLens === "food"
        ? "Food"
        : null;
}
