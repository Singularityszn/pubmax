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
  /** The basemap style the boot prefetched, for the style-less adoption swap. */
  fetchedStyle: unknown;
  openingStreetsClear: (() => void) | null;
  pendingTapVenueId: string | null;
  paintedAt: number | null;
  detachForAdoption: (keepReveal: boolean) => void;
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

/** The canvas's own map options, handed to the adopted map so a style-less
 *  boot map gets the same style, sprite hold and bounds a fresh map gets. */
export interface AdoptEarlyMapOptions {
  style: string | maplibregl.StyleSpecification;
  transformStyle?: maplibregl.TransformStyleFunction;
  maxBounds?: maplibregl.LngLatBoundsLike;
}

export function tryAdoptEarlyMap(
  targetContainer: HTMLDivElement,
  {
    eligible,
    theme,
    options,
  }: {
    eligible: boolean;
    theme: "light" | "dark";
    options?: AdoptEarlyMapOptions;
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
    // A pubs source already on the map means the boot painted (or is a frame
    // from painting) its clusters: the reveal machinery stays armed through
    // the handoff, so the early map finishes its own reveal on the adopted
    // canvas instead of being severed mid-flight.
    const hasPubs = Boolean(early.map.getSource("pubs"));
    early.detachForAdoption(hasPubs);
    const mapContainer = early.map.getContainer();
    mapContainer.style.position = "absolute";
    mapContainer.style.inset = "0";
    mapContainer.style.width = "100%";
    mapContainer.style.height = "100%";
    targetContainer.appendChild(mapContainer);
    document.documentElement.dataset.earlyMap = "adopted";
    early.host.style.display = "none";
    early.map.resize();
    if (hasPubs) {
      earlyPubsMaps.add(early.map);
    }
    if (early.revealed || hasPubs) {
      markEarlyMapReady();
    }
    if (!early.styleLoaded) {
      // The boot built its map on the opening picture and the basemap swap
      // never landed: give it the real style exactly as a fresh map gets it.
      // The boot's prefetched style object is used when it has one, so the
      // swap never refetches.
      const style = (early.fetchedStyle ?? options?.style) as
        | string
        | maplibregl.StyleSpecification
        | undefined;
      if (style) {
        early.map.setStyle(style, {
          diff: false,
          ...(options?.transformStyle ? { transformStyle: options.transformStyle } : {}),
        });
      }
    }
    if (options?.maxBounds) {
      // The boot's bounds were a UK-wide pre-adoption net; adoption takes
      // the city bounds a fresh map gets.
      early.map.setMaxBounds(options.maxBounds);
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
