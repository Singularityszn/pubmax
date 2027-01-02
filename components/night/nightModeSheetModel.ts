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
  /** Where the way home starts. Null while nobody is leaving. */
  leavingFrom: PlanPlace | null;
  /** Where the train is read: where the way home starts, or the current pub, or the next one while nobody has reached any. */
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

type PlanPlace = Pick<PlanStopDTO, "venueId" | "venueName">;

/**
 * The host leaves from the pub where they tapped Get home. A guest has nothing to tap, so the last pub is theirs, and
 * it changes only when the group goes on to another last pub while this one is still in the route.
 */
function wayHomeStart({ plan, stops, currentStop, nextStop }: { plan: PlanState | null } & ReturnType<typeof cardStops>, leaving?: Leaving): PlanPlace | null {
  if (!plan || plan.ending || !leaving) return null;
  const { isHost, getHome, saved } = leaving;
  const atLastStop = currentStop !== null && !nextStop;
  if (!isHost && atLastStop && (!saved || stops.some((stop) => stop.venueId === saved.venueId))) return currentStop;
  if (isHost && !getHome) return null;
  return saved ?? (getHome ? currentStop ?? nextStop : null);
}

type Leaving = { isHost: boolean; getHome: boolean; saved?: PlanPlace };

export function deriveNightModeSheetRouteModel({
  plan,
  report,
  stopIndex,
  canCheckIn = false,
  leaving,
  coords,
  lastTrain,
}: {
  plan: PlanState | null;
  report: PlanGetInReportDTO | null;
  stopIndex: number;
  canCheckIn?: boolean;
  leaving?: Leaving;
  coords: readonly VenueCoord[] | null;
  lastTrain: TaggedLastTrain | null;
}): NightModeSheetRouteModel {
  const progress = plan ? nightProgress(plan) : null;
  const shown = cardStops(plan, progress, stopIndex, canCheckIn);
  const { stops, cursor, currentStop, nextStop } = shown;
  const leavingFrom = wayHomeStart({ plan, ...shown }, leaving);
  const coordOf = (stop: PlanPlace | null) => stop
    ? (coords?.find((venue) => canonicalBundledVenueId(venue.id) === canonicalBundledVenueId(stop.venueId)) ?? null)
    : null;
  const signals = new Map(
    (report?.stops ?? []).map((signal) => [canonicalBundledVenueId(signal.venueId), signal]),
  );
  const place = currentStop ?? nextStop;
  const currentSignal = place ? (signals.get(canonicalBundledVenueId(place.venueId)) ?? null) : null;
  const currentCoord = coordOf(currentStop);
  const nextCoord = coordOf(nextStop);
  const placeCoord = coordOf(leavingFrom ?? place);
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
    leavingFrom,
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
