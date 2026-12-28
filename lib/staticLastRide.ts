// "Last ride home" for a city network with no live feed: the nearest stop from a
// bundled seed and a typical last service per day-type. Each city module supplies
// its stops, clocks and words. The provenance line says the answer is typical, so
// the card never pretends this is a live board.
//
// Decision maths reuse computeLastPintDecision from lib/tfl.ts (transport-
// agnostic: walk + last departure + buffer).

import "server-only";

import { clockMinutes } from "@/lib/clock";
import { haversineKm } from "@/lib/haversine";
import { LAST_RIDE_OPERATOR, type LastRideProviderId, type LastRideResult } from "@/lib/lastRide";
import { londonWallClockDate } from "@/lib/londonWallTime";
import {
  computeLastPintDecision,
  formatLastJourney,
  minutesUntilDeparture,
  serviceDayTypeForDate,
  walkMinutesForKm,
  type DayType,
  type JourneyTime,
  type NearestPub,
} from "@/lib/tfl";
import { holidayTimetableNote, tflTimetableApplies } from "@/lib/tflTimetableDays";

type StaticStation = {
  id: string;
  name: string;
  lat: number;
  lng: number;
  lines: string[];
};

type NearestStaticStation = StaticStation & {
  distanceKm: number;
  distanceM: number;
};

type StaticLastRideConfig = {
  provider: LastRideProviderId;
  /** Human mode word for copy: "train" | "tram" | "subway". */
  modeLabel: string;
  provenance: string;
  lineColour: string;
  /** Line name for a stop whose seed row lists no lines. */
  fallbackLineName: string;
  /** Stands in for the stop name when the seed has no stop to offer. */
  unknownStationName: string;
  noStationsError: string;
  stations: StaticStation[];
  /**
   * Typical last departure per service day. The hour is 24 or more after
   * midnight, as in the TfL timetable, so the shared clock maths apply.
   */
  typicalLast: Record<DayType, JourneyTime>;
  /**
   * "MM-DD" days when this operator changes its hours, beside 24, 25 and 26
   * December, 1 January and the bank holidays. No typical clock covers them.
   */
  daysOffTimetable: readonly string[];
};

type StaticLastRideInput = {
  lat: number;
  lng: number;
  now?: Date;
  nearestPubs?: NearestPub[];
  destinationLabel?: string | null;
  stations?: StaticStation[];
};

function slugLineId(lineName: string): string {
  return lineName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function createStaticLastRide(config: StaticLastRideConfig) {
  const { provider, modeLabel, provenance, typicalLast } = config;

  /** Nearest stop to a point, or null when there are no stops. */
  function nearestStation(
    lat: number,
    lng: number,
    stations: StaticStation[] = config.stations,
  ): NearestStaticStation | null {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    let best: NearestStaticStation | null = null;
    for (const station of stations) {
      const distanceKm = haversineKm([lng, lat], [station.lng, station.lat]);
      if (!best || distanceKm < best.distanceKm) {
        best = { ...station, distanceKm, distanceM: distanceKm * 1000 };
      }
    }
    return best;
  }

  /**
   * Full answer for a point: nearest stop, typical last services, walk estimate,
   * and a Last Pint-style decision. Never throws.
   */
  function computeLastRide({
    lat,
    lng,
    now = new Date(),
    nearestPubs = [],
    destinationLabel = null,
    stations,
  }: StaticLastRideInput): LastRideResult & { error?: string } {
    const shared = {
      generatedAt: new Date().toISOString(),
      staticFallback: true,
      provider,
      modeLabel,
    };

    const nearest = nearestStation(lat, lng, stations);
    if (!nearest) {
      return {
        error: config.noStationsError,
        station: { id: "", name: config.unknownStationName, distanceM: 0 },
        trains: [],
        departures: [],
        decision: computeLastPintDecision({
          minutesUntilLastTrain: null,
          walkMinutesEstimate: 0,
          stationName: config.unknownStationName,
          lineNames: [],
          disruptionOnNeededLine: false,
          destinationLabel,
          live: false,
          now,
        }),
        nearestPubs: [],
        ...shared,
        provenance,
      };
    }

    const station = {
      id: nearest.id,
      name: nearest.name,
      distanceM: Math.round(nearest.distanceM),
    };
    const localNow = londonWallClockDate(now);
    if (!tflTimetableApplies(localNow, config.daysOffTimetable)) {
      // No clock, and no provenance either: that caption describes a typical time.
      return {
        station,
        trains: [],
        departures: [],
        decision: computeLastPintDecision({
          minutesUntilLastTrain: null,
          walkMinutesEstimate: walkMinutesForKm(nearest.distanceKm),
          stationName: nearest.name,
          lineNames: nearest.lines,
          disruptionOnNeededLine: true,
          disruptionSummary: holidayTimetableNote(LAST_RIDE_OPERATOR[provider], modeLabel),
          destinationLabel,
          live: true,
          now,
        }),
        nearestPubs,
        ...shared,
      };
    }

    const { clock, pastMidnight } = formatLastJourney(
      typicalLast[serviceDayTypeForDate(localNow)],
    );
    const lines = (nearest.lines.length > 0 ? nearest.lines : [config.fallbackLineName]).map(
      (lineName) => ({
        lineId: slugLineId(lineName),
        lineName,
        colour: config.lineColour,
      }),
    );

    return {
      station,
      trains: lines.map((line) => ({ ...line, clock, pastMidnight })),
      // The typical last is the only "scheduled" time per line: no invented
      // mid-evening cadence.
      departures: lines.map((line) => ({ ...line, times: [clock], live: false })),
      decision: computeLastPintDecision({
        minutesUntilLastTrain: minutesUntilDeparture(
          clockMinutes(clock),
          pastMidnight,
          localNow.getHours() * 60 + localNow.getMinutes(),
        ),
        walkMinutesEstimate: walkMinutesForKm(nearest.distanceKm),
        stationName: nearest.name,
        lineNames: nearest.lines,
        disruptionOnNeededLine: false,
        destinationLabel,
        // "We have a usable static timetable answer", so the decision can leave
        // live_data_unavailable. The provenance still says it is not a live board.
        live: true,
        now,
      }),
      nearestPubs,
      ...shared,
      provenance,
    };
  }

  return { provider, modeLabel, provenance, typicalLast, nearestStation, computeLastRide };
}
