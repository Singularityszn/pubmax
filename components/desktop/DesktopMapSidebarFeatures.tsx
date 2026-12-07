"use client";

import dynamic from "next/dynamic";
import type { ReactNode } from "react";
import type * as maplibregl from "maplibre-gl";

import type { CityId } from "@/lib/cities";
import type { DrinkCategory } from "@/lib/drinks";
import type { GoldenPintSignals } from "@/lib/goldenPint";
import type { UkBaseRestore } from "@/lib/pubMap";
import type { Venue } from "@/lib/venues";

const MapBestPintCard = dynamic(() => import("@/components/map/goldenPint/MapBestPintCard"), { ssr: false });

export default function DesktopMapSidebarFeatures({
  pinsRevealed,
  allDrinkLanes,
  spoonsValueActive,
  favoritePintActive,
  map,
  venues,
  signals,
  cityId,
  near,
  drink,
  onOpen,
  onRestoreBasePub,
  tonight,
}: {
  pinsRevealed: boolean;
  allDrinkLanes: boolean;
  spoonsValueActive: boolean;
  favoritePintActive: boolean;
  map: maplibregl.Map | null;
  venues: readonly Venue[];
  signals: GoldenPintSignals;
  cityId: CityId;
  near: { lat: number; lng: number } | null;
  drink: DrinkCategory;
  onOpen: (venueId: string) => void;
  onRestoreBasePub: (restore: UkBaseRestore) => void;
  tonight: ReactNode;
}) {
  return (
    <>
      {pinsRevealed && allDrinkLanes && !spoonsValueActive && !favoritePintActive ? (
        <div className="desktopGoldenPintSlot">
          <MapBestPintCard
            map={map}
            venues={venues}
            signals={signals}
            cityId={cityId}
            near={near}
            drink={drink}
            onOpen={onOpen}
            onRestoreBasePub={onRestoreBasePub}
          />
        </div>
      ) : null}
      <div className="desktopTonightLaneSlot">{tonight}</div>
    </>
  );
}
