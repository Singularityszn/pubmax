"use client";

import dynamic from "next/dynamic";
import { useCallback, type ComponentProps, type ReactNode } from "react";
import type * as maplibregl from "maplibre-gl";

import DesktopMapSidebarFeatures from "@/components/desktop/DesktopMapSidebarFeatures";
import type MapPriceFilterChipsComponent from "@/components/map/MapPriceFilterChips";
import { MapSplitListOpeningHead } from "@/components/map/MapSplitListOpening";
import type MapSplitListComponent from "@/components/map/MapSplitList";
import "@/components/desktop/desktopMapShell.css";

const MapPriceFilterChips = dynamic(() => import("@/components/map/MapPriceFilterChips"), {
  ssr: false,
});

// The list beside the map, from 1024px only, so a phone never loads it. Its
// headed frame holds the lane while the chunk loads, so the map stage never
// opens full width and then shrinks under the reader.
function OpeningList() {
  return (
    <section className="mapSplitList" aria-busy="true" aria-label="Pubs in this view">
      <MapSplitListOpeningHead />
    </section>
  );
}

const MapSplitList = dynamic(() => import("@/components/map/MapSplitList"), {
  ssr: false,
  loading: OpeningList,
});

type DesktopSplitShellProps = Omit<ComponentProps<typeof MapSplitListComponent>, "sidebarFeatures" | "map"> & {
  map: maplibregl.Map | null;
  visible: boolean;
  waitingForMap?: boolean;
  tonight: ReactNode;
  /** Says which pub a list row is about to open, so Back can return to the list's camera. */
  onOpeningFromListRow: (venueId: string) => void;
};

export function DesktopMapSplitShell({
  visible,
  waitingForMap,
  tonight,
  onOpeningFromListRow,
  ...splitList
}: DesktopSplitShellProps) {
  const { onSelectVenue, onSelectUkBasePub } = splitList;
  const selectVenue = useCallback((id: string) => {
    onOpeningFromListRow(id);
    onSelectVenue(id);
  }, [onOpeningFromListRow, onSelectVenue]);
  const selectUkBasePub = useCallback((pub: Parameters<typeof onSelectUkBasePub>[0]) => {
    onOpeningFromListRow(pub.id);
    onSelectUkBasePub(pub);
  }, [onOpeningFromListRow, onSelectUkBasePub]);
  if (!visible) return null;
  if (waitingForMap) return <OpeningList />;
  return (
    <MapSplitList
      {...splitList}
      onSelectVenue={selectVenue}
      onSelectUkBasePub={selectUkBasePub}
      sidebarFeatures={<DesktopMapSidebarFeatures tonight={tonight} />}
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
