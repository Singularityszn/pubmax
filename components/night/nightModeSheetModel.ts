import { clampStopIndex } from "@/lib/activePlan";
import { nightProgress } from "@/lib/nightProgress";
import { canonicalBundledVenueId } from "@/lib/bundledVenueAliases";
import { crewPresence, type CrewMemberDTO } from "@/lib/crew";
import { haversineKm } from "@/lib/haversine";
import type { PlanGetInReportDTO, PlanGetInStopDTO } from "@/lib/planGetIn";
import type { PlanState, PlanStopDTO } from "@/lib/plan";
import { legMinutes } from "@/lib/routeLegs";
import type { LastPintDecision } from "@/lib/tfl";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import type { VenueKind } from "@/lib/venues";

export type VenueCoord = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  cheapestPrice: number | null;
  kind?: VenueKind;
};

export type KeepGoingExtension = VenueCoord & { distanceKm: number };

export type LastTrainSlim = {
  generatedAt?: string;
  station?: { name?: string } | null;
  decision?: LastPintDecision | null;
};

type TaggedLastTrain = {
  venueId: string;
  data: LastTrainSlim;
};

export type NightModeSheetRouteModel = {
  stops: PlanStopDTO[];
  cursor: number;
  sharedProgress: boolean;
  /** Someone checked in at the current stop. */
  checkedIn: boolean;
  currentStop: PlanStopDTO | null;
  nextStop: PlanStopDTO | null;
  currentSignal: PlanGetInStopDTO | null;
  currentCoord: VenueCoord | null;
  /** Where the next stop is, for its ways to get there (NightWaysThere). */
  nextCoord: VenueCoord | null;
  nextStopWalkMinutes: number | null;
  keepGoingExtensions: KeepGoingExtension[];
  currentTrain: LastTrainSlim | null;
  arrived: CrewMemberDTO[];
};

function rankKeepGoingExtensions(
  coords: readonly VenueCoord[],
  currentCoord: VenueCoord,
  routeVenueIds: ReadonlySet<string>,
): KeepGoingExtension[] {
  const routeIds = new Set([...routeVenueIds].map(canonicalBundledVenueId));
  return coords
    .filter(
      (venue) => isPubVenueKind(venue.kind) && !routeIds.has(canonicalBundledVenueId(venue.id)),
    )
    .map((venue) => ({
      ...venue,
      distanceKm: haversineKm(
        [currentCoord.lng, currentCoord.lat],
        [venue.lng, venue.lat],
      ),
    }))
    .filter((venue) => venue.distanceKm <= 2.5)
    .sort((left, right) => left.distanceKm - right.distanceKm)
    .slice(0, 2);
}

export function deriveNightModeSheetRouteModel({
  plan,
  report,
  stopIndex,
  coords,
  lastTrain,
}: {
  plan: PlanState | null;
  report: PlanGetInReportDTO | null;
  stopIndex: number;
  coords: readonly VenueCoord[] | null;
  lastTrain: TaggedLastTrain | null;
}): NightModeSheetRouteModel {
  const progress = plan ? nightProgress(plan) : null;
  const stops = progress?.stops ?? [];
  const cursor = progress?.actions.length ? progress.meetingIndex : clampStopIndex(stopIndex, stops.length);
  const currentStop = stops[cursor] ?? null;
  const nextStop = plan?.ending || progress?.finishedRoute ? null : stops[cursor + 1] ?? null;
  const signals = new Map(
    (report?.stops ?? []).map((signal) => [canonicalBundledVenueId(signal.venueId), signal]),
  );
  const currentSignal = currentStop
    ? (signals.get(canonicalBundledVenueId(currentStop.venueId)) ?? null)
    : null;
  const currentCoord = currentStop
    ? (coords?.find((venue) => canonicalBundledVenueId(venue.id) === canonicalBundledVenueId(currentStop.venueId)) ?? null)
    : null;
  const nextCoord = nextStop
    ? (coords?.find((venue) => canonicalBundledVenueId(venue.id) === canonicalBundledVenueId(nextStop.venueId)) ?? null)
    : null;
  const nextStopWalkMinutes =
    currentCoord && nextCoord
      ? legMinutes(
          haversineKm(
            [currentCoord.lng, currentCoord.lat],
            [nextCoord.lng, nextCoord.lat],
          ),
          "walk",
        )
      : null;
  const keepGoingExtensions =
    currentCoord && coords
      ? rankKeepGoingExtensions(
          coords,
          currentCoord,
          new Set(stops.map((stop) => stop.venueId)),
        )
      : [];
  const currentTrain =
    currentCoord && lastTrain && canonicalBundledVenueId(lastTrain.venueId) === canonicalBundledVenueId(currentCoord.id)
      ? lastTrain.data
      : null;
  const arrived = (plan?.crew ?? []).filter((member) => {
    const presence = crewPresence(member.status);
    return presence.arrived || presence.arriving;
  });

  return {
    stops,
    cursor,
    sharedProgress: Boolean(progress?.actions.length),
    checkedIn: progress?.checkedIn ?? false,
    currentStop,
    nextStop,
    currentSignal,
    currentCoord,
    nextCoord,
    nextStopWalkMinutes,
    keepGoingExtensions,
    currentTrain,
    arrived,
  };
}
