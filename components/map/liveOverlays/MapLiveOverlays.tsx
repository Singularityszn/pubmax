"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useSyncExternalStore, type ComponentProps } from "react";

import type { CrewFocus } from "./CrewMapPicker";
import { useHasBeenHere } from "@/components/map/beenHere/useBeenHere";
import type { SunChaserMap } from "@/components/map/sunChaser/SunChaserLayer";
import { readProviderAccountRevision, subscribeProviderIdentityRevision } from "@/lib/authProviderRevision";
import { liveLocationNightSnapshot, readLiveLocationNight, subscribeLiveLocationNight } from "@/lib/liveLocationNight";
import { endLiveWalk, readLiveWalk, subscribeLiveWalk } from "@/lib/liveWalk";
import type { DrinkCategory } from "@/lib/drinks";
import { subscribeTwentyBuys, twentyBuysOn } from "@/lib/twentyBuys";
import type { Venue } from "@/lib/venues";

// Sun Chaser's maths and map layer load only once its chip is on.
const SunChaserLayer = dynamic(() => import("@/components/map/sunChaser/SunChaserLayer"), { ssr: false });
// The crew's dots load only for a reader who is in tonight's Plan or Open Crew.
const CrewLiveLocationLayer = dynamic(() => import("@/components/map/liveOverlays/CrewLiveLocationLayer"), { ssr: false });
// The Been here marks load only for a reader whose list holds a pub.
const BeenHereLayer = dynamic(() => import("@/components/map/beenHere/BeenHereLayer"), { ssr: false });
// The £20 lens loads only once its chip is on, and only where the map counts one drink.
const TwentyBuysLayer = dynamic(() => import("@/components/map/twentyBuys/TwentyBuysLayer"), { ssr: false });

// The walk to a pub loads only once a reader starts one.
const LiveWalk = dynamic(() => import("@/components/map/liveWalk/LiveWalk"), { ssr: false });

/** Mounted only over a live map: while it listens, Directions can stay on our map. */
function LiveWalkHost({ map, onFocus }: { map: ComponentProps<typeof LiveWalk>["map"]; onFocus?: CrewFocus }) {
  const target = useSyncExternalStore(subscribeLiveWalk, readLiveWalk, () => null);
  useEffect(() => endLiveWalk, []);
  return target ? <LiveWalk key={`${target.latitude},${target.longitude}`} map={map} target={target} onFocus={onFocus} /> : null;
}

/** Map layers that follow live state. Each one draws nothing and loads nothing until it is needed. */
export default function MapLiveOverlays({ map, onCrewFocus, sunChaserOn, venues, drink }: {
  onCrewFocus?: CrewFocus;
  map: SunChaserMap | null; sunChaserOn: boolean; venues: readonly Venue[]; drink: DrinkCategory | null;
}) {
  const snapshot = useSyncExternalStore(subscribeLiveLocationNight, liveLocationNightSnapshot, () => "");
  const owner = useSyncExternalStore(subscribeProviderIdentityRevision, readProviderAccountRevision, () => 0);
  const night = useMemo(() => readLiveLocationNight(snapshot), [snapshot]);
  const hasBeenHere = useHasBeenHere();
  const twentyBuys = useSyncExternalStore(subscribeTwentyBuys, twentyBuysOn, () => false);
  return (
    <>
      {map ? <LiveWalkHost map={map} onFocus={onCrewFocus} /> : null}
      {sunChaserOn ? <SunChaserLayer map={map} venues={venues} /> : null}
      {hasBeenHere && map ? <BeenHereLayer map={map} /> : null}
      {twentyBuys && drink ? <TwentyBuysLayer map={map} drink={drink} /> : null}
      {night && map ? <CrewLiveLocationLayer key={`${owner}:${night.planId}:${night.via}`} map={map} night={night} onCrewFocus={onCrewFocus} /> : null}
    </>
  );
}
