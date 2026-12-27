"use client";

import FairPintMapLoader, { warmFairPintMap } from "@/components/map/fairpint/FairPintMapLoader";
import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";

import { afterBasemapDrawn, afterPinsVisible } from "@/lib/performanceMarks";
import { getOpenEarlyDetail } from "@/components/map/getOpenEarlyDetail";
import { loadMapCanvas } from "@/components/map/loadMapCanvas";
import { loadVenueSheet } from "@/components/map/loadVenueSheet";
import MapLoadingSkeleton from "@/components/map/MapLoadingSkeleton";
import { MapPricesReadContext, UkPriceTotalsContext } from "@/components/map/mapPricesReadContext";
import { BoroughBoundsContext } from "@/components/map/boroughBoundsContext";
import type { BoroughBounds } from "@/lib/queryBoroughBounds";
import { mapPanelWarmup, opensOnPhoneMap, shouldWarmMapIntent, warmCityMapFirstPaint, warmMapFirstPaint } from "@/lib/mapWarmup";
import { readOfferVenueIds } from "@/lib/offerVenueIds";
import { hasNationalMapTarget } from "@/lib/ukNationalBrowse";
import { LONDON_MAP_TITLE, resolveMapDisplayName } from "@/lib/mapDisplayName";
import type { CityId } from "@/lib/cities";
import { DEFAULT_CITY_ID, getCity } from "@/lib/cities";
import { ONBOARDING_DISMISSED_KEY } from "@/lib/onboardingDismissal";
import type { UkPlaceMapArrival } from "@/lib/ukPlaceSearch";
import type { UkPriceTotals } from "@/lib/ukPriceTotals.server";
import type { ZonePintIndex } from "@/lib/zones";
// PubMap and PubMapCanvas load side by side from this shell: the canvas is
// warmed when this module runs and PubMap renders below. A module both of them
// import therefore ships in both chunk groups, unless this shell already holds
// it. Both read the venue, list and restaurant models, so the shell holds
// those and each crosses the wire once.
import "@/lib/venues";
import "@/lib/ukBasePubs";
import "@/lib/mapVenueList";
import "@/lib/londonRestaurants";
import "@/components/mobile/mobileMapShell.css";
import "@/components/mobile/exploreMapDock.css";

// next/dynamic hands its loading component no props, so the city the shell is
// about reaches the held skeleton through context instead. The placeholder
// renders in PubMap's own position, inside the provider below.
const MapSkeletonCityContext = createContext<string>("");

function DynamicMapSkeleton() {
  return <MapLoadingSkeleton cityDisplayName={useContext(MapSkeletonCityContext)} />;
}

// Start the map code while React hydrates. Fair Pint keeps its drag handoff.
if (typeof window !== "undefined") {
  const canWarm = () => !document.hidden && mapPanelWarmup(navigator) === "parallel";
  // The opening canvas can show its pins before LazyVenueInspector loads.
  afterPinsVisible(() => {
    if (canWarm()) void readOfferVenueIds();
  });
  // The opening canvas shows its pins while PubMap still downloads, so the sheet waits for the real map.
  // A phone pin opens a price preview first. A press can prepare the full sheet.
  // PubMap warms the phone shell and the preview price: from here they would carry its modules again.
  afterBasemapDrawn(() => {
    if (canWarm() && !opensOnPhoneMap()) void loadVenueSheet().catch(() => {});
  });
  const path = window.location.pathname;
  // A direct pub link has already asked for its price. The rest of the
  // inspector still waits for the map.
  if (new URLSearchParams(window.location.search).get("sel")) {
    void import("@/components/map/VenuePeekPintPrice").catch(() => {});
  }
  if (path === "/map" || path === "/map/") {
    warmMapFirstPaint(loadMapCanvas);
    if (shouldWarmMapIntent(window.navigator)) warmFairPintMap();
  }
}

// lib/onboardingDismissal.ts owns the dismissal key and its storage contract.
function restoreOnboardingDismissal(): null {
  if (typeof window === "undefined") return null;
  try {
    if (
      window.localStorage.getItem(ONBOARDING_DISMISSED_KEY) === "1" &&
      window.sessionStorage.getItem(ONBOARDING_DISMISSED_KEY) !== "1"
    ) {
      window.sessionStorage.setItem(ONBOARDING_DISMISSED_KEY, "1");
    }
  } catch {
    // Storage can throw (private mode / quota); the overlay then just keeps
    // its previous per-session behaviour.
  }
  return null;
}

function persistOnboardingDismissal(): void {
  try {
    if (
      window.sessionStorage.getItem(ONBOARDING_DISMISSED_KEY) === "1" &&
      window.localStorage.getItem(ONBOARDING_DISMISSED_KEY) !== "1"
    ) {
      window.localStorage.setItem(ONBOARDING_DISMISSED_KEY, "1");
    }
  } catch {
    // Best-effort only — see restoreOnboardingDismissal.
  }
}

const subscribeNever = () => () => {};

type PubMaxingShellProps = {
  cityId?: CityId;
  boroughBounds?: readonly BoroughBounds[];
  fairPintPrelude?: ReactNode;
  // Server-resolved uncovered-place arrival, checked against our own place
  // index (lib/ukPlaceIndex.server). The client never reads the place name off
  // the query string, so no stranger's copy can be rendered as ours, and a soft
  // navigation cannot lose the arrival to an empty location.search at mount.
  placeArrival?: UkPlaceMapArrival | null;
  /** Explicit UK-wide browse (`/map?uk=1`). Passed to PubMap as nationalBrowse. */
  ukNationalBrowse?: boolean;
  nationalWalk?: boolean;
  /** The published fare-zone medians (`loadZonePintIndex`), so every surface prints one figure per zone. */
  zonePintIndex?: ZonePintIndex | null;
  /** The London zone comparison for the search guides. */
  pricesReadLine?: string | null;
  /** How many prices we list, for the search panel. */
  priceTotals?: UkPriceTotals | null;
};

export default function PubMaxingShell({
  cityId = DEFAULT_CITY_ID,
  boroughBounds = [],
  fairPintPrelude,
  placeArrival = null,
  ukNationalBrowse = false,
  nationalWalk = false,
  zonePintIndex = null,
  pricesReadLine = null,
  priceTotals = null,
}: PubMaxingShellProps) {
  // Lazy initializer = runs exactly once, before the dynamic PubMap (ssr:false)
  // can possibly have mounted and read the sessionStorage flag.
  useState(restoreOnboardingDismissal);

  // Start the first frame's two certain dependencies after React commits this
  // shell. Starting the dynamic import inside a state initializer updates
  // Next's development style runtime while this component is still rendering.
  useEffect(() => {
    warmCityMapFirstPaint(cityId, loadMapCanvas);
    if (typeof document === "undefined" || !document.documentElement.dataset.mapGround) return;
    // A price card can open before hydration or while the app map loads.
    const warmPanel = () => {
      if (!getOpenEarlyDetail()) return;
      document.removeEventListener("toggle", warmPanel, true);
      void loadVenueSheet().catch(() => {});
    };
    document.addEventListener("toggle", warmPanel, true);
    warmPanel();
    return () => document.removeEventListener("toggle", warmPanel, true);
  }, [cityId]);
  // Defer the check after clicks and key presses so PubMap can write its
  // dismissal before the shell persists it.
  useEffect(() => {
    const onInteract = () => {
      window.setTimeout(persistOnboardingDismissal, 0);
    };
    window.addEventListener("click", onInteract, true);
    window.addEventListener("keydown", onInteract, true);
    return () => {
      window.removeEventListener("click", onInteract, true);
      window.removeEventListener("keydown", onInteract, true);
    };
  }, []);

  // Same name PubMap prints once it mounts, so the held frame and the live map
  // never call the same map two things.
  // A selection-only link receives the cached document, so its query is available here on the client.
  const nationalTarget = useSyncExternalStore(subscribeNever, () => hasNationalMapTarget(window.location.search), () => nationalWalk);
  const mapDisplayName = resolveMapDisplayName({
    placeName: placeArrival?.name,
    ukNationalBrowse: ukNationalBrowse || nationalTarget,
    cityDisplayName: getCity(cityId).displayName,
  });

  useEffect(() => {
    if (!nationalTarget || nationalWalk || placeArrival || ukNationalBrowse) return;
    // Next can install the cached title after mount or restore it on a map URL update.
    let original = "";
    let title = "";
    const syncTitle = () => {
      if (!document.title.startsWith(LONDON_MAP_TITLE)) return;
      original = document.title;
      title = original.replace(LONDON_MAP_TITLE, `${mapDisplayName} pub map`);
      document.title = title;
    };
    syncTitle();
    const observer = new MutationObserver(syncTitle);
    observer.observe(document.head, { childList: true, characterData: true, subtree: true });
    return () => {
      observer.disconnect();
      if (title && document.title === title) document.title = original;
    };
  }, [mapDisplayName, nationalTarget, nationalWalk, placeArrival, ukNationalBrowse]);

  return (
    <MapSkeletonCityContext.Provider value={mapDisplayName}>
      <MapPricesReadContext.Provider value={nationalTarget ? null : pricesReadLine}>
        <h1 className="sr-only">{mapDisplayName} pub map</h1>
        {fairPintPrelude}
        <BoroughBoundsContext.Provider value={boroughBounds}>
          <UkPriceTotalsContext.Provider value={priceTotals}>
            <FairPintMapLoader
              loading={<DynamicMapSkeleton />}
              key={cityId}
              cityId={cityId}
              placeArrival={placeArrival}
              nationalBrowse={ukNationalBrowse}
              zonePintIndex={zonePintIndex}
            />
          </UkPriceTotalsContext.Provider>
        </BoroughBoundsContext.Provider>
      </MapPricesReadContext.Provider>
    </MapSkeletonCityContext.Provider>
  );
}
