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
  /** Every pub was skipped and nobody checked in, so there is no stop to lead with. */
  skippedAll: boolean;
  currentStop: PlanStopDTO | null;
  nextStop: PlanStopDTO | null;
  /** Where the train and the crowd are read: the current pub, or the next one while nobody has reached any. */
  placeCoord: VenueCoord | null;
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

/**
 * The group is where somebody last checked in, and the next pub follows from the same records. Before any check-in
 * a person who can check in has no current pub. Anyone else has the place they marked on this device.
 */
function cardStops(plan: PlanState | null, progress: ReturnType<typeof nightProgress> | null, stopIndex: number, canCheckIn: boolean) {
  if (!progress) return { stops: [], cursor: 0, currentStop: null, nextStop: null };
  const { stops, actions, reached, next } = progress;
  const marked = !actions.length && (!canCheckIn || plan?.ending) ? stops[clampStopIndex(stopIndex, stops.length)] : undefined;
  const currentStop = reached ?? marked ?? null;
  const cursor = currentStop ? stops.indexOf(currentStop) : 0;
  return { stops, cursor, currentStop, nextStop: plan?.ending ? null : (marked ? stops[cursor + 1] : next) ?? null };
}

export function deriveNightModeSheetRouteModel({
  plan,
  report,
  stopIndex,
  canCheckIn = false,
  coords,
  lastTrain,
}: {
  plan: PlanState | null;
  report: PlanGetInReportDTO | null;
  stopIndex: number;
  canCheckIn?: boolean;
  coords: readonly VenueCoord[] | null;
  lastTrain: TaggedLastTrain | null;
}): NightModeSheetRouteModel {
  const progress = plan ? nightProgress(plan) : null;
  const { stops, cursor, currentStop, nextStop } = cardStops(plan, progress, stopIndex, canCheckIn);
  const signals = new Map(
    (report?.stops ?? []).map((signal) => [canonicalBundledVenueId(signal.venueId), signal]),
  );
  const place = currentStop ?? nextStop;
  const currentSignal = place ? (signals.get(canonicalBundledVenueId(place.venueId)) ?? null) : null;
  const currentCoord = currentStop
    ? (coords?.find((venue) => canonicalBundledVenueId(venue.id) === canonicalBundledVenueId(currentStop.venueId)) ?? null)
    : null;
  const nextCoord = nextStop
    ? (coords?.find((venue) => canonicalBundledVenueId(venue.id) === canonicalBundledVenueId(nextStop.venueId)) ?? null)
    : null;
  const placeCoord = currentStop ? currentCoord : nextCoord;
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
    placeCoord && lastTrain && canonicalBundledVenueId(lastTrain.venueId) === canonicalBundledVenueId(placeCoord.id)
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
    skippedAll: progress?.skippedAll ?? false,
    currentStop,
    nextStop,
    placeCoord,
    currentSignal,
    currentCoord,
    nextCoord,
    nextStopWalkMinutes,
    keepGoingExtensions,
    currentTrain,
    arrived,
  };
}
