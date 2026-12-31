import type { LngLat } from "@/lib/routeMiniMap";
import { PLAN_HEADING } from "@/lib/planCopy";
import { roundWalkCorners } from "@/lib/walkCorners";
import { WALK_KMH, type TimedStop } from "@/lib/walkMinutes";

export type MapRouteStop = TimedStop & {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  mapLabel?: string;
  /** Original one-based stop number while a shared route has missing pubs. */
  partialRouteNumber?: number;
};

export type CuratedWalk = {
  kicker: string;
  description: string;
  bestTime: string;
  mapActionLabel: string;
  accessNotes: string[];
  stops: (MapRouteStop & { source: string; note: string })[];
  /** Tidied by `tidyWalkPath` before it is stored, so the page carries no point the line does not need. */
  path: LngLat[];
  source: string;
  observedOn: string;
  credit: string;
  distanceKm: number;
};

export function curatedWalkKm(walk: CuratedWalk): number {
  return walk.distanceKm;
}

export function curatedWalkLine(walk: CuratedWalk): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: [{ type: "Feature", properties: { source: "curated" },
      geometry: { type: "LineString", coordinates: roundWalkCorners(walk.path) } }],
  };
}

export function curatedPlannerTitle(crawl: { name: string; walk?: CuratedWalk } | null): string {
  return crawl?.walk ? crawl.name : PLAN_HEADING;
}

export function curatedWalkMinutes(walk: CuratedWalk): number {
  return Math.ceil(walk.distanceKm / WALK_KMH * 60);
}

export function curatedWalkSheetProps(walk: CuratedWalk | undefined, open: boolean, selectionToken: number) {
  return walk && open ? { surface: "solid" as const, mapInteractive: true, kicker: walk.kicker,
    requestedSnap: "half" as const, venueRevealSettleSequence: selectionToken } : {};
}
