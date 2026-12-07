"use client";

import dynamic from "next/dynamic";
import type { ComponentProps, ReactNode } from "react";
import type * as maplibregl from "maplibre-gl";

import DesktopMapDiscoveryControls from "@/components/desktop/DesktopMapDiscoveryControls";
import DesktopMapSidebarFeatures from "@/components/desktop/DesktopMapSidebarFeatures";
import type MapPriceFilterChipsComponent from "@/components/map/MapPriceFilterChips";
import type MapSplitListComponent from "@/components/map/MapSplitList";
import "@/components/desktop/desktopMapShell.css";

export { DesktopMapDiscoveryControls };

const MapPriceFilterChips = dynamic(() => import("@/components/map/MapPriceFilterChips"), {
  ssr: false,
});

// The list beside the map, from 1024px only, so a phone never loads it. Its
// empty frame holds the lane while the chunk loads, so the map stage never
// opens full width and then shrinks under the reader.
const MapSplitList = dynamic(() => import("@/components/map/MapSplitList"), {
  ssr: false,
  loading: () => <section className="mapSplitList" aria-busy="true" aria-label="Pubs in this view" />,
});

type DesktopSplitShellProps = Omit<ComponentProps<typeof MapSplitListComponent>, "sidebarFeatures" | "map"> & {
  map: maplibregl.Map | null;
  visible: boolean;
  pinsRevealed: boolean;
  allDrinkLanes: boolean;
  spoonsValueActive: boolean;
  favoritePintActive: boolean;
  canvasVenues: ComponentProps<typeof DesktopMapSidebarFeatures>["venues"];
  signals: ComponentProps<typeof DesktopMapSidebarFeatures>["signals"];
  cityId: ComponentProps<typeof DesktopMapSidebarFeatures>["cityId"];
  drink: ComponentProps<typeof DesktopMapSidebarFeatures>["drink"];
  onOpenVenue: ComponentProps<typeof DesktopMapSidebarFeatures>["onOpen"];
  onRestoreBasePub: ComponentProps<typeof DesktopMapSidebarFeatures>["onRestoreBasePub"];
  tonight: ReactNode;
};

export function DesktopMapSplitShell({
  visible,
  pinsRevealed,
  allDrinkLanes,
  spoonsValueActive,
  favoritePintActive,
  canvasVenues,
  signals,
  cityId,
  drink,
  onOpenVenue,
  onRestoreBasePub,
  tonight,
  ...splitList
}: DesktopSplitShellProps) {
  if (!visible) return null;
  return (
    <MapSplitList
      {...splitList}
      sidebarFeatures={
        <DesktopMapSidebarFeatures
          pinsRevealed={pinsRevealed}
          allDrinkLanes={allDrinkLanes}
          spoonsValueActive={spoonsValueActive}
          favoritePintActive={favoritePintActive}
          map={splitList.map}
          venues={canvasVenues}
          signals={signals}
          cityId={cityId}
          near={splitList.reader}
          drink={drink}
          onOpen={onOpenVenue}
          onRestoreBasePub={onRestoreBasePub}
          tonight={tonight}
        />
      }
    />
  );
}

export function buildDesktopLayersPriceFilter({
  mobileViewport,
  allLanes,
  hasLensLabel,
  priceCapFilter,
  filters,
  onFiltersChange,
  matches,
}: {
  mobileViewport: boolean;
  allLanes: boolean;
  hasLensLabel: boolean;
  priceCapFilter: boolean;
  filters: ComponentProps<typeof MapPriceFilterChipsComponent>["filters"];
  onFiltersChange: ComponentProps<typeof MapPriceFilterChipsComponent>["onFiltersChange"];
  matches: ComponentProps<typeof MapPriceFilterChipsComponent>["matches"];
}): ((close: () => void) => ReactNode) | undefined {
  if (mobileViewport || !allLanes || hasLensLabel || !priceCapFilter) return undefined;
  return function renderDesktopPriceFilter(close: () => void) {
    return (
      <MapPriceFilterChips filters={filters} onFiltersChange={onFiltersChange} onPicked={close} matches={matches} />
    );
  };
}
