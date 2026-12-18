"use client";

import type * as maplibregl from "maplibre-gl";

import { markEarlyMapReady } from "@/lib/earlyMapState";

interface EarlyMapHandle {
  map: maplibregl.Map;
  container: HTMLDivElement;
  host: HTMLElement;
  theme: "light" | "dark";
  styleLoaded: boolean;
  revealed: boolean;
  basemapPainted: boolean;
  takenSprite: string | null;
  openingStreetsClear: (() => void) | null;
  pendingTapVenueId: string | null;
  paintedAt: number | null;
  detachForAdoption: () => void;
  dispose: () => void;
}

type EarlyMapWindow = Window & {
  __pubmaxEarlyMap?: EarlyMapHandle | null;
};

const earlyPubsMaps = new WeakSet<maplibregl.Map>();

export function clearEarlyPubsSource(map: maplibregl.Map): void {
  earlyPubsMaps.delete(map);
}

export function hasEarlyPubsSource(map: maplibregl.Map): boolean {
  return earlyPubsMaps.has(map);
}

export function disposeEarlyMap(): void {
  if (typeof window === "undefined") return;
  const win = window as EarlyMapWindow;
  const early = win.__pubmaxEarlyMap;
  win.__pubmaxEarlyMap = null;
  if (early) {
    try {
      early.dispose();
    } catch {
      // Early map may already be torn down on context loss or navigation.
    }
  }
  const root = document.documentElement;
  if (root.dataset.earlyMap && root.dataset.earlyMap !== "adopted") {
    root.dataset.earlyMap = "off";
  }
}

export interface AdoptedEarlyMap {
  map: maplibregl.Map;
  styleLoaded: boolean;
  revealed: boolean;
  basemapPainted: boolean;
  takenSprite: string | null;
  openingStreetsClear: (() => void) | null;
  pendingTapVenueId: string | null;
}

export function tryAdoptEarlyMap(
  targetContainer: HTMLDivElement,
  {
    eligible,
    theme,
  }: {
    eligible: boolean;
    theme: "light" | "dark";
  },
): AdoptedEarlyMap | null {
  if (typeof window === "undefined") return null;
  const win = window as EarlyMapWindow;
  const early = win.__pubmaxEarlyMap;
  if (!early) return null;
  win.__pubmaxEarlyMap = null;

  if (!eligible || early.theme !== theme) {
    try {
      early.dispose();
    } catch {
      // Ignore cleanup failures from an unused early map.
    }
    document.documentElement.dataset.earlyMap = "off";
    return null;
  }

  try {
    early.detachForAdoption();
    const mapContainer = early.map.getContainer();
    mapContainer.style.position = "absolute";
    mapContainer.style.inset = "0";
    mapContainer.style.width = "100%";
    mapContainer.style.height = "100%";
    targetContainer.appendChild(mapContainer);
    document.documentElement.dataset.earlyMap = "adopted";
    early.host.style.display = "none";
    early.map.resize();
    const hasPubs = Boolean(early.map.getSource("pubs"));
    if (hasPubs) {
      earlyPubsMaps.add(early.map);
    }
    if (early.revealed || hasPubs) {
      markEarlyMapReady();
    }
    return {
      map: early.map,
      styleLoaded: early.styleLoaded,
      revealed: early.revealed,
      basemapPainted: early.basemapPainted,
      takenSprite: early.takenSprite,
      openingStreetsClear: early.openingStreetsClear,
      pendingTapVenueId: early.pendingTapVenueId,
    };
  } catch {
    try {
      early.dispose();
    } catch {
      // Ignore cleanup failures on partial adoption.
    }
    document.documentElement.dataset.earlyMap = "off";
    return null;
  }
}
