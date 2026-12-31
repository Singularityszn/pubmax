import "server-only";

// GET /api/last-train?lat=..&lng=..  ->  LastTrainResult
// GET /api/last-train?lat=..&lng=..&scope=stable  ->  stable timetable result
//
// "Last Pint": given a point (a pub), find the nearest Tube/rail station, when the
// last train of the night leaves each serving line, what's due next right now, a
// pub-native decision ("order one more" ... "train risk"), and the 3 nearest pubs
// to the station for a final pint by the platform. Covers user stories 19-24.
//
// Strategy
//  1. Nearest station: lib/tflStations.server.ts lists the stations nearest
//     first from the bundled pack, each with the lines that serve it.
//  2. Per line (capped at LINE_CAP to respect the ~50 req/min keyless rate limit):
//     - Last train: `GET /Line/{lineId}/Timetable/{stationId}` → today's day-type
//       schedule's `lastJourney`. TfL's plain timetable call sometimes returns a
//       *disambiguation* (Brixton→Walthamstow vs the reverse) instead of a
//       timetable; when it does we follow the offered direction URIs and merge
//       their schedules. Hours roll past 24 for after-midnight / Night Tube
//       services. formatLastJourney handles that.
//     - The live request uses departure predictions from one
//       `GET /StopPoint/{id}/Arrivals` read with a timetable fallback per line.
//       The stable scope skips Arrivals and the decision so the card can
//       prefetch scheduled times.
//  3. Per direction, pick the LATEST lastJourney across its matching schedules.
//     The line's time is the EARLIEST of those: the drinker can need any direction.
//     The decision names the next one still catchable, across lines and directions.
//  4. Both scopes use `GET /Line/{ids}/Status` to exclude reported closures
//     and suspensions. `tflTimetableApplies` determines whether the normal
//     timetable covers the service day.
//  5. Decision: computeLastPintDecision (lib/tfl.ts, pure + unit tested) combines
//     the last train, a haversine walk estimate, a fixed buffer and disruption
//     state into one of the five pub-native states.
//  6. Nearest pubs: haversine (lib/haversine.ts) against the bundled venue index,
//     sorted by distance to the station, top 3 with id/name/price.
//
// If TfL gives no answer for the station, the route returns HTTP 200 with an
// `error` and no times. It still names the station from the bundled list.
// A timetable held in memory is not an answer: with no line status and no
// read answered in the request, the held last train is not shown.
// A point with no station in reach gets its nearest station, the distance and
// `stationOutOfReach`. TfL is not asked, so that answer carries no `error`.

import { publicApiError } from "@/lib/apiError";
import {
  computeLastPintDecision,
  decisionAt,
  formatLastJourney,
  lineColour,
  matchesDayType,
  minutesUntilDeparture,
  SERVICE_DAY_ROLLBACK_HOUR,
  serviceDayTypeForDate,
  walkMinutesForKm,
  type DayType,
  type LastTrain,
  type LastTrainLeaveBy,
  type LastTrainResult,
  type NearestPub,
  type NextDepartures,
  type WalkBasis,
} from "@/lib/tfl";
import { CITIES, pointInCityBounds } from "@/lib/cities";
import { haversineKm } from "@/lib/haversine";
import { londonWallClockDate } from "@/lib/londonWallTime";
import { isLastRideLimited } from "@/lib/lastRideRateLimit";
import { cachedStableValue } from "@/lib/stableValueCache.server";
import { chooseByStreetWalk, streetWalkMetres } from "@/lib/stationWalkAccess";
import { tflGet } from "@/lib/tflClient.server";
import { nearestTflStationAtAnyDistance, nearestTflStations, type TflStation } from "@/lib/tflStations.server";
import { dailyTimetableDay, serviceDayEnd } from "@/lib/tflDailyTimetable";
import { closureReachesLastTrains, lineStatusesFromBody } from "@/lib/tflDisruption";
import { isTflGoodService, isTflLineDisruption } from "@/lib/tflLineStatus";
import {
  journeyRank,
  mergeTimetableSchedules,
  timetableForDay,
  type Schedule,
} from "@/lib/tflTimetableRead.server";
import { HOLIDAY_TIMETABLE_NOTE, tflTimetableApplies } from "@/lib/tflTimetableDays";
import { peekPricedVenues } from "@/lib/venuePriceIndex";
import {
  awaitCachedValueForRequest,
  LAST_TRAIN_SHARED_PRODUCER_TIMEOUT_MS,
  runSharedProducer,
} from "@/lib/lastTrainStableCache.server";
import { lastTrainServiceRank } from "@/lib/tonightGetHome";

// Cap the timetable fan-out so a busy interchange (many lines) can't blow the
// keyless rate limit; four lines is plenty for a "head home" glance.
const LINE_CAP = 4;
// TfL publishes no timetable for these modes. Asking for one gets an empty
// answer, which is not a failed check.
const MODES_WITHOUT_TIMETABLE = new Set(["overground", "elizabeth-line", "national-rail"]);

function linesWithoutTimetable(station: StopPoint): ReadonlySet<string> {
  return new Set(
    (station.lineModeGroups ?? [])
      .filter((group) => MODES_WITHOUT_TIMETABLE.has(group.modeName ?? ""))
      .flatMap((group) => group.lineIdentifier ?? []),
  );
}
// --- Minimal shapes for just the fields we read off the TfL responses. ---

type StopPointLine = { id?: string; name?: string };
type StopPoint = {
  id?: string;
  commonName?: string;
  distance?: number;
  lines?: StopPointLine[];
  lineModeGroups?: { modeName?: string; lineIdentifier?: string[] }[];
  lat?: number;
  lon?: number;
};

function servingLines(station: StopPoint): StopPointLine[] {
  const seen = new Set<string>();
  const lines: StopPointLine[] = [];
  for (const line of station.lines ?? []) {
    if (!line.id || seen.has(line.id)) continue;
    seen.add(line.id);
    lines.push(line);
    if (lines.length >= LINE_CAP) break;
  }
  return lines;
}

const TIMETABLE_CACHE_TTL_MS = 6 * 60 * 60_000;
// Long enough for the stable read and the live read of one card to share a call.
const STATUS_CACHE_TTL_MS = 60_000;

// The card can show the station with no time, so a stalled TfL request must
// not occupy the browser or a serverless function for the platform timeout.
// This is an upstream-response budget, not an end-to-end SLO: local response
// work and the rate limiter still sit outside it. Keep completed reads at
// the deadline. A missing status alone does not invalidate the timetable.
const LAST_TRAIN_ROUTE_BUDGET_MS = 1_800;

// TfL Arrivals: one entry per vehicle currently predicted for this stop.
type ArrivalPrediction = {
  lineId?: string;
  lineName?: string;
  timeToStation?: number; // seconds from now
  expectedArrival?: string; // ISO
};

/** A line's schedules at a station and the moment TfL gave them. */
type TimetableCopy = {
  schedules: Schedule[];
  span: ReturnType<typeof lastJourneysForDay>;
  readAt: number;
  /** TfL's whole answer is valid, and every journey in it is on another day or in the morning. */
  noneToday?: boolean;
};
const NO_TIMETABLE: TimetableCopy = { schedules: [], span: null, readAt: 0 };

// Gather every schedule from a timetable response. If TfL handed back a
// disambiguation (no routes, but direction options), follow each offered URI and
// merge the schedules it yields. Bounded: one read for each direction.
async function collectSchedules(
  lineId: string,
  stationId: string,
  dayType: DayType,
  nowInstant: Date,
  signal?: AbortSignal,
): Promise<TimetableCopy> {
  if (signal?.aborted) return NO_TIMETABLE;
  const day = dailyTimetableDay(nowInstant);
  const key = `${lineId}:${stationId}:${day.key}:${dayType}`;
  const producer = cachedStableValue(
    "timetables",
    key,
    TIMETABLE_CACHE_TTL_MS,
    () => runSharedProducer(async (signal) => {
      const path = `/Line/${encodeURIComponent(lineId)}/Timetable/${encodeURIComponent(stationId)}`;
      let settled = true;
      const read = async (uri: string) => {
        const answer = await timetableForDay(uri, day, (found) => !found.every((s) => isNoLastTrain(s, dayType)), signal);
        settled &&= answer?.settled ?? false;
        return answer;
      };
      const direct = await read(path);
      if (!direct) return NO_TIMETABLE;
      const schedules = await mergeTimetableSchedules(direct, read);
      const span = lastJourneysForDay(schedules, dayType);
      // Only a whole answer can show that the other direction has no last train.
      if (span?.oneDirection && !settled) return NO_TIMETABLE;
      if (span) return { schedules, span, readAt: Date.now() };
      const noneToday = settled && schedules.length > 0 && schedules.every((s) => isNoLastTrain(s, dayType));
      return { ...NO_TIMETABLE, noneToday };
    }),
    (copy) => copy.span !== null || copy.noneToday === true,
  );
  return awaitCachedValueForRequest(producer, signal, NO_TIMETABLE);
}

// In a closure TfL can list one early run as a direction's whole day (05:22 at Ickenham).
// The earliest real last train is 20:40, at Kensington (Olympia) on weekdays.
const LAST_TRAINS_FROM = 18 * 60;

/** A valid schedule for another day, or one that ends in the morning. A malformed one proves nothing. */
function isNoLastTrain({ name, lastJourney }: Schedule, dayType: DayType): boolean {
  const rank = lastJourney ? journeyRank(lastJourney) : null;
  return Boolean(name) && rank !== null && (!matchesDayType(name!, dayType) || rank < LAST_TRAINS_FROM);
}

// A direction's last train is its latest journey. A person can need either
// direction, so `first` is the earliest of those and `last` the latest.
export function lastJourneysForDay(
  schedules: Schedule[],
  dayType: DayType,
): { first: number; last: number; oneDirection?: true } | null {
  const byDirection = new Map<string | undefined, number>();
  for (const schedule of schedules) {
    if (!schedule.name || !matchesDayType(schedule.name, dayType)) continue;
    if (!schedule.lastJourney) continue;
    const rank = journeyRank(schedule.lastJourney);
    if (rank === null) continue;
    byDirection.set(schedule.direction, Math.max(rank, byDirection.get(schedule.direction) ?? rank));
  }
  // A response can contain only another day's trains or no usable last journey.
  // Never present the other direction's time as the last train for the line.
  if (schedules.some((s) => !byDirection.has(s.direction))) return null;
  const evening = [...byDirection.values()].filter((rank) => rank >= LAST_TRAINS_FROM);
  if (!evening.length) return null;
  const endsLate = (s: Schedule) => (byDirection.get(s.direction) ?? 0) >= LAST_TRAINS_FROM;
  if (schedules.some((s) => !endsLate(s) && !isNoLastTrain(s, dayType))) return null;
  return {
    first: Math.min(...evening),
    last: Math.max(...evening),
    ...(evening.length < byDirection.size ? { oneDirection: true as const } : {}),
  };
}

// One line's last trains at one station on today's day-type, formatted for the
// card. `clock` is the earliest across directions. Returns null if the line has
// no schedule matching today (or TfL failed for it). The caller omits that line.
function lastTrainForLine(
  lineId: string,
  lineName: string,
  span: TimetableCopy["span"],
): LastTrain | null {
  if (!span) return null;

  const hour = Math.floor(span.first / 60);
  const { clock, pastMidnight } = formatLastJourney({ hour, minute: span.first % 60 });
  const later = formatLastJourney({ hour: Math.floor(span.last / 60), minute: span.last % 60 }).clock;
  return {
    lineId, lineName, colour: lineColour(lineId), clock, pastMidnight, serviceHour: hour,
    ...(span.last > span.first ? { laterClock: later } : {}),
  };
}

// When to leave for each last train, soonest first. Measured from "now" by ACTUAL
// clock time (C2): a train that has already left tonight reads as past, never
// ~24h ahead.
function leaveBysForTrains(
  trains: LastTrain[],
  goodService: ReadonlyMap<string, boolean>,
  spanOf: (lineId: string) => TimetableCopy["span"],
  walkMinutes: number,
  nowMinutes: number,
  now: Date,
): LastTrainLeaveBy[] {
  return trains
    .flatMap(({ lineId, lineName }) => {
      const span = spanOf(lineId);
      if (!span) return [];
      return [...new Set([span.first, span.last])].map((rank): LastTrainLeaveBy => {
        const hour = Math.floor(rank / 60);
        const { clock, pastMidnight } = formatLastJourney({ hour, minute: rank % 60 });
        const minutes = minutesUntilDeparture(rank % MINUTES_PER_DAY, pastMidnight, nowMinutes, now, hour);
        return {
          lineName,
          ...(goodService.get(lineId) ? { goodService: true as const } : {}),
          clock,
          leaveByIso: new Date(now.getTime() + (minutes - walkMinutes) * 60_000).toISOString(),
          ...(rank > span.first || span.oneDirection ? { oneDirection: true as const } : {}),
        };
      });
    })
    .sort((a, b) => Date.parse(a.leaveByIso) - Date.parse(b.leaveByIso));
}

// How many upcoming departures to show per line (user story 20: "next 2-3").
const DEPARTURES_PER_LINE = 3;
// How many nearest pubs to surface for "a final pint by the platform" (story 22).
const NEAREST_PUB_COUNT = 3;

// Format a Date to a "HH:MM" wall-clock string in London local time (arrivals
// come back as absolute ISO instants; timetable fallback entries are already
// day-relative minutes. Both funnel through this so the card sees one shape).
function toLondonClock(d: Date): string {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(d);
}

function nextDeparturesForLine(
  lineId: string,
  arrivals: ArrivalPrediction[] | null,
): { clock: string }[] {
  if (!arrivals) return [];
  return arrivals
    .filter((a) => a.lineId === lineId)
    .map((a) => {
      if (a.expectedArrival) {
        const d = new Date(a.expectedArrival);
        if (!Number.isNaN(d.getTime())) return { clock: toLondonClock(d), sortKey: d.getTime() };
      }
      const seconds = a.timeToStation ?? 0;
      const d = new Date(Date.now() + seconds * 1000);
      return { clock: toLondonClock(d), sortKey: d.getTime() };
    })
    .sort((a, b) => a.sortKey - b.sortKey)
    .slice(0, DEPARTURES_PER_LINE)
    .map(({ clock }) => ({ clock }));
}

const MINUTES_PER_DAY = 24 * 60;

// "Now" in the SERVICE-DAY frame that timetable ranks use. TfL writes a
// past-midnight journey as hour >= 24 on the prior day's schedule, so 00:28 is
// rank 1468. The raw wall clock at 00:20 is 20, which would make every evening
// rank look upcoming; in the service frame it is 1460. `londonWall` is a Date
// whose local fields are London wall-clock time (see londonNow below).
export function serviceFrameNowMinutes(londonWall: Date): number {
  const minutes = londonWall.getHours() * 60 + londonWall.getMinutes();
  return londonWall.getHours() < SERVICE_DAY_ROLLBACK_HOUR
    ? minutes + MINUTES_PER_DAY
    : minutes;
}

// Timetable-based fallback for "next departures" when live Arrivals is empty for
// a line (e.g. after the last live vehicle but before we've given up on the
// night, or Arrivals is temporarily quiet). Reuses the same schedules the
// last-train lookup already collected, with no extra TfL calls, and picks the
// smallest-rank journeys that are still >= "now". `nowMinutes` MUST be in the
// service-day frame (serviceFrameNowMinutes), the frame the ranks are in. When
// nothing is still to come it returns none: a departed train is never listed as
// a next departure, and the caller drops a line with no times.
export function nextFromSchedulesAfter(
  schedules: Schedule[],
  dayType: DayType,
  nowMinutes: number,
): { clock: string }[] {
  const ranked: number[] = [];
  for (const schedule of schedules) {
    if (!schedule.name || !matchesDayType(schedule.name, dayType)) continue;
    if (!schedule.lastJourney) continue;
    const rank = journeyRank(schedule.lastJourney);
    if (rank !== null) ranked.push(rank);
  }
  const clocks = ranked
    .filter((rank) => rank >= nowMinutes)
    .sort((a, b) => a - b)
    .map((rank) => formatLastJourney({ hour: Math.floor(rank / 60), minute: rank % 60 }).clock);
  return [...new Set(clocks)].slice(0, DEPARTURES_PER_LINE).map((clock) => ({ clock }));
}

// Missing predictions alone do not indicate a disruption. `schedules` is null
// for a line with no TfL timetable.
function departuresForLine(
  lineId: string,
  lineName: string,
  arrivals: ArrivalPrediction[] | null,
  schedules: Schedule[] | null,
  dayType: DayType,
  nowMinutes: number,
): NextDepartures {
  const live = nextDeparturesForLine(lineId, arrivals);
  if (live.length > 0 || !schedules) {
    return {
      lineId,
      lineName,
      colour: lineColour(lineId),
      times: live.map((l) => l.clock),
      live: true,
    };
  }
  return scheduledDeparturesForLine(lineId, lineName, schedules, dayType, nowMinutes);
}

function scheduledDeparturesForLine(
  lineId: string,
  lineName: string,
  schedules: Schedule[],
  dayType: DayType,
  nowMinutes: number,
): NextDepartures {
  const fallback = nextFromSchedulesAfter(schedules, dayType, nowMinutes);
  return {
    lineId,
    lineName,
    colour: lineColour(lineId),
    times: fallback.map((f) => f.clock),
    live: false,
  };
}

type LineDisruptions = {
  goodService: ReadonlyMap<string, boolean>;
  summary: string | null;
  affectedLineIds: ReadonlySet<string>;
  /** Lines whose normal timetable cannot be used. */
  closedLineIds: ReadonlySet<string>;
  /** Lines that TfL reports closed at this moment. */
  closedNowLineIds: ReadonlySet<string>;
};
const STATUS_UNAVAILABLE: LineDisruptions = {
  summary: null,
  goodService: new Map(),
  affectedLineIds: new Set(),
  closedLineIds: new Set(),
  closedNowLineIds: new Set(),
};
// "Service Closed" is not here: TfL also says it every night after the last train.
// A suspended line can reopen before its last train, but its clock is no longer safe to rely on.
const CLOSED_LINE = new Set(["Closed", "Planned Closure", "Suspended"]);

/** A holiday invalidates the normal timetable but does not imply that every line is closed. */
function holidayDisruptions(status: LineDisruptions, lineIds: string[]): LineDisruptions {
  const all = new Set(lineIds);
  return { ...status, summary: status.summary ?? HOLIDAY_TIMETABLE_NOTE, affectedLineIds: all, closedLineIds: all };
}

// A null summary can mean good service or no usable status. The cache must
// distinguish them so the next request can retry a failed check.
async function lineDisruptions(
  lineIds: string[],
  now: Date,
  signal?: AbortSignal,
): Promise<LineDisruptions> {
  if (lineIds.length === 0 || signal?.aborted) return STATUS_UNAVAILABLE;
  const ids = lineIds.join(",");
  const producer = cachedStableValue(
    "statuses",
    `${serviceDayEnd(now)}:${ids}`,
    STATUS_CACHE_TTL_MS,
    () => runSharedProducer((producerSignal) =>
      tflGet<unknown>(`/Line/${encodeURIComponent(ids)}/Status`, {
        retries: 0,
        timeoutMs: LAST_TRAIN_SHARED_PRODUCER_TIMEOUT_MS,
        signal: producerSignal,
      }).then((body) => summarizeLineStatuses(body, now)),
    ),
    (status) => status !== STATUS_UNAVAILABLE,
  );
  return awaitCachedValueForRequest(producer, signal, STATUS_UNAVAILABLE);
}

// No status and no time: TfL did not answer for this station. The same holds
// with no status and no read answered in this request, because a timetable
// held in memory cannot show that the line runs tonight.
function tflGaveNoAnswer(
  status: LineDisruptions,
  trains: (LastTrain | null)[],
  departures: NextDepartures[],
  arrivalsAnswered: boolean,
  timetableReadNow: boolean,
): boolean {
  if (status !== STATUS_UNAVAILABLE) return false;
  const hasTimes = trains.some((train) => train !== null) || departures.some((line) => line.times.length > 0);
  return !hasTimes || !(arrivalsAnswered || timetableReadNow);
}

export function summarizeLineStatuses(body: unknown, now: Date): LineDisruptions {
  const goodService = new Map<string, boolean>();
  const affectedLineIds = new Set<string>();
  const closedLineIds = new Set<string>();
  const closedNowLineIds = new Set<string>();
  const notes: string[] = [];
  const text = (value: unknown) => typeof value === "string" ? value.trim() : "";
  let hasStatus = false;
  for (const line of lineStatusesFromBody(body) ?? []) {
    const id = text(line.id);
    if (!id || !Array.isArray(line.lineStatuses)) continue;
    let firstDisruption: string | undefined;
    for (const detail of line.lineStatuses) {
      const description = text(detail?.statusSeverityDescription);
      // A second status can contradict the first, even when it warrants no warning.
      if (goodService.get(id) !== false) goodService.set(id, isTflGoodService(description, detail?.statusSeverity));
      if (!description) continue;
      hasStatus = true;
      if (!isTflLineDisruption(description, now)) continue;
      // TfL files National Rail notices as "Special Service" with only a link as the reason. A Tube strike has the same status.
      if (description === "Special Service" && line.modeName === "national-rail" && /^https?:\/\/\S+$/.test(text(detail.reason))) continue;
      if (CLOSED_LINE.has(description)) closedNowLineIds.add(id);
      // A closure that ends before the evening says nothing about tonight's last train.
      if (description === "Planned Closure" && !closureReachesLastTrains(detail.validityPeriods, now)) continue;
      firstDisruption ??= description;
      if (CLOSED_LINE.has(description)) closedLineIds.add(id);
    }
    if (!firstDisruption) continue;
    affectedLineIds.add(id);
    notes.push(`${text(line.name) || id}: ${firstDisruption}`);
  }
  if (!hasStatus) return STATUS_UNAVAILABLE;
  return { goodService, summary: notes.length > 0 ? notes.join(" · ") : null, affectedLineIds, closedLineIds, closedNowLineIds };
}

// The 3 nearest pubs to the station (user story 22) reuse the shared
// haversine (lib/haversine.ts) against the bundled, price-carrying venue list
// (lib/venuePriceIndex.ts, memoized from the same dataset venueIndex.ts reads).
function nearestPubsToStation(stationLat: number, stationLng: number): NearestPub[] {
  const venues = peekPricedVenues();
  if (!venues) return [];
  const withDistance = venues.map((v) => ({
    v,
    km: haversineKm([stationLng, stationLat], [v.longitude, v.latitude]),
  }));
  withDistance.sort((a, b) => a.km - b.km);
  return withDistance.slice(0, NEAREST_PUB_COUNT).map(({ v }) => ({
    id: v.id,
    name: v.name,
    price: v.cheapestPrice,
  }));
}

// Shared-cache lifetime for the stable scope. Its `departures` are "next after
// now" and its `trains` are the current service day's timetable, so neither may
// outlive a couple of minutes, and the whole lifetime (fresh plus stale) ends at
// or before the next 04:00 London service-day rollover, when the day type and so
// the timetable change. The server's in-memory TfL caches still absorb the load.
const STABLE_SHARED_MAX_AGE_S = 60;
const STABLE_STALE_WHILE_REVALIDATE_S = 60;

// Leave time for a response to reach the browser before the service changes.
function timetableDeadline(requestedAt: Date): number {
  return serviceDayEnd(requestedAt) - 5_000;
}

export function stableCacheControl(requestedAt: Date, sentAt: number): string {
  const untilRollover = Math.floor((timetableDeadline(requestedAt) - sentAt) / 1_000);
  const maxAge = Math.min(STABLE_SHARED_MAX_AGE_S, untilRollover);
  if (maxAge <= 0) return "no-store";
  const swr = Math.min(STABLE_STALE_WHILE_REVALIDATE_S, untilRollover - maxAge);
  return swr > 0
    ? `public, s-maxage=${maxAge}, stale-while-revalidate=${swr}`
    : `public, s-maxage=${maxAge}`;
}

function json(
  body: unknown,
  opts: { status?: number } = {},
): Response {
  const { status = 200 } = opts;
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
    },
  });
}

// Walk estimate: venue (the point the card was called with) → station, at a
// brisk walking pace. Inside the street-walk area it follows the streets
// (lib/stationWalkAccess); everywhere else it is the straight line. The
// response's `walkBasis` says which, so the card never passes one off as the
// other.
function walkToStation(
  from: { lat: number; lng: number },
  station: StopPoint,
): { walkMinutesEstimate: number; walkBasis: WalkBasis } {
  if (typeof station.lat !== "number" || typeof station.lon !== "number") {
    return { walkMinutesEstimate: walkMinutesForKm(0), walkBasis: "straight" };
  }
  const to = { lat: station.lat, lng: station.lon };
  const streetMetres = streetWalkMetres(from, { ...to, name: station.commonName });
  if (streetMetres !== null) {
    return { walkMinutesEstimate: walkMinutesForKm(streetMetres / 1_000), walkBasis: "street" };
  }
  return {
    walkMinutesEstimate: walkMinutesForKm(haversineKm([from.lng, from.lat], [to.lng, to.lat])),
    walkBasis: "straight",
  };
}

export async function runLastTrainRoute(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const stableOnly = params.get("scope") === "stable";
  const lat = Number.parseFloat(params.get("lat") ?? "");
  const lng = Number.parseFloat(params.get("lng") ?? "");
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return publicApiError("Add valid lat and lng coordinates.", "INVALID_REQUEST", 400);
  }
  if (!pointInCityBounds(lat, lng, CITIES.london)) {
    const decision = computeLastPintDecision({
      minutesUntilLastTrain: null,
      walkMinutesEstimate: 0,
      stationName: "Nearest station",
      lineNames: [],
      disruptionOnNeededLine: false,
      destinationLabel: null,
      live: false,
    });
    return json({
      error: "Last Pint is only available for London pubs right now.",
      station: null,
      trains: [],
      departures: [],
      ...(stableOnly ? {} : { decision }),
      nearestPubs: [],
      generatedAt: new Date().toISOString(),
    });
  }
  if (await isLastRideLimited(request, stableOnly ? "last-train-stable" : "last-train")) {
    return publicApiError("Too many requests, slow down.", "RATE_LIMITED", 429, { retryable: true });
  }
  const routeController = new AbortController();
  const routeTimer = setTimeout(() => routeController.abort(), LAST_TRAIN_ROUTE_BUDGET_MS);
  try {
  // Ignore any legacy ?destination= query so home/station labels cannot land in
  // access logs or edge caches.
  const destinationLabel = null;

  // Fail closed. With no answer from TfL for the station, the card gets the
  // station from the bundled list and no time. No shared HTTP cache holds
  // this, so the next request asks TfL again.
  const withoutTimes = (known: TflStation): Response => {
    const lineNames = known.lines.slice(0, LINE_CAP).map((line) => line.name);
    const decision = computeLastPintDecision({
      minutesUntilLastTrain: null,
      walkMinutesEstimate: walkMinutesForKm(known.distance / 1_000),
      stationName: known.commonName,
      lineNames,
      disruptionOnNeededLine: false,
      destinationLabel,
      live: false,
    });
    return json({
      error:
        "Couldn't reach TfL just now. Showing the nearest known station from our map. Check live times before you head out.",
      station: { id: known.id, name: known.commonName, distanceM: Math.round(known.distance) },
      trains: [],
      departures: [],
      ...(stableOnly ? {} : { decision }),
      // Optional venue context is cache-only. A cold dataset read must never
      // start inside this bounded response path.
      nearestPubs: nearestPubsToStation(known.lat, known.lon),
      generatedAt: new Date().toISOString(),
      staticFallback: true,
    });
  };

  const nearest = chooseByStreetWalk({ lat, lng }, nearestTflStations({ lat, lng }));
  if (!nearest) {
    // No station in reach. TfL is not asked, so this is not an outage answer:
    // it names the nearest station and its distance, and claims no time.
    const far = nearestTflStationAtAnyDistance({ lat, lng });
    return json({
      station: { id: far.id, name: far.commonName, distanceM: Math.round(far.distance) },
      trains: [],
      departures: [],
      nearestPubs: [],
      generatedAt: new Date().toISOString(),
      stationOutOfReach: true,
    });
  }

  const nowInstant = new Date();
  const now = londonWallClockDate(nowInstant);
  // Service-day rollback (C1): between midnight and ~04:00 the still-running
  // trains belong to the PREVIOUS calendar day's service (TfL encodes them as
  // hour>=24 on the prior day's schedule). Resolve the timetable against that
  // service day-type, not the raw weekday, or we drop the real last train.
  const dayType = serviceDayTypeForDate(now);
  // Raw wall-clock minutes, for minutesUntilDeparture's own frame handling.
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  // Service-day frame (00:20 is 1460), the frame timetable ranks are in.
  const serviceNowMinutes = serviceFrameNowMinutes(now);

  // 2) Unique serving lines, capped, resolved concurrently.
  const lines = servingLines(nearest);
  const lineIds = lines.map((l) => l.id as string);
  const untimed = linesWithoutTimetable(nearest);
  const timedLines = lines.filter((line) => !untimed.has(line.id as string));

  // One request reads each TfL address once: the line status, the station's
  // Arrivals for every line, and one timetable for each line.
  const arrivalsPath = `/StopPoint/${encodeURIComponent(nearest.id as string)}/Arrivals`;
  const [copies, arrivals, status] = await Promise.all([
    Promise.all(timedLines.map((line) => collectSchedules(line.id as string, nearest.id as string, dayType, nowInstant, routeController.signal))),
    stableOnly || lines.length === 0
      ? null
      : tflGet<ArrivalPrediction[]>(arrivalsPath, { signal: routeController.signal }),
    lineDisruptions(lineIds, nowInstant, routeController.signal),
  ]);
  const spanOf = new Map(timedLines.map((line, index) => [line.id as string, copies[index]!.span]));
  const schedulesOf = new Map(timedLines.map((line, index) => [line.id as string, copies[index]!.schedules]));
  const lastTrainResults = timedLines.map((line, index) =>
    lastTrainForLine(line.id as string, line.name ?? (line.id as string), copies[index]!.span),
  );
  const departureResults = (stableOnly ? timedLines : lines).map((line) =>
    departuresForLine(
      line.id as string,
      line.name ?? (line.id as string),
      arrivals,
      schedulesOf.get(line.id as string) ?? null,
      dayType,
      serviceNowMinutes,
    ),
  );
  const timetableReadNow = copies.some((copy) => copy.schedules.length > 0 && copy.readAt >= nowInstant.getTime());
  if (tflGaveNoAnswer(status, lastTrainResults, departureResults, arrivals !== null, timetableReadNow)) {
    return withoutTimes(nearest);
  }

  // Venue enrichment is optional and cache-only. A cold dataset read must not
  // start inside this bounded response path, even when critical reads finish
  // early enough to leave apparent headroom.
  const nearestPubs =
    typeof nearest.lat === "number" &&
    typeof nearest.lon === "number" &&
    !routeController.signal.aborted
      ? nearestPubsToStation(nearest.lat, nearest.lon)
      : [];

  // Keep only lines we actually resolved; sort earliest-departing first so the
  // most urgent "leave now" line is at the top. Ranked in the service-day frame:
  // a string sort puts "00:15" before "23:50".
  const disruption = tflTimetableApplies(now) ? status : holidayDisruptions(status, lineIds);
  const onTimetable = (lineId: string) => !disruption.closedLineIds.has(lineId);
  const trains: LastTrain[] = lastTrainResults
    .filter((t): t is LastTrain => t !== null && onTimetable(t.lineId))
    .sort((a, b) => lastTrainServiceRank(a) - lastTrainServiceRank(b));

  const departures: NextDepartures[] = departureResults.filter(
    // TfL still predicts empty trains leaving the sidings on a line it has closed.
    // A line that is closed now lists no departure. Its last train stays in `trains`.
    (d) => d.times.length > 0 && !status.closedNowLineIds.has(d.lineId) && (d.live || onTimetable(d.lineId)),
  );

  // Check after serialization. Even formatting the answer can cross 04:00.
  const end = timetableDeadline(nowInstant);
  const forCurrentService = (response: Response) => {
    const sentAt = Date.now();
    if (sentAt >= end) return withoutTimes(nearest);
    if (stableOnly && trains.length > 0) {
      response.headers.set("date", new Date(sentAt).toUTCString());
      response.headers.set("cache-control", stableCacheControl(nowInstant, sentAt));
    }
    return response;
  };
  if (stableOnly) {
    return forCurrentService(json({
      station: {
        id: nearest.id,
        name: nearest.commonName ?? "Nearest station",
        distanceM: Math.round(nearest.distance ?? 0),
      },
      trains,
      departures,
      nearestPubs,
      generatedAt: new Date().toISOString(),
    }));
  }

  const { walkMinutesEstimate, walkBasis } = walkToStation({ lat, lng }, nearest);

  const leaveBys = leaveBysForTrains(trains, status.goodService, (lineId) => spanOf.get(lineId) ?? null, walkMinutesEstimate, nowMinutes, nowInstant);
  const final = leaveBys.at(-1);
  // A line with no time can still run, so the final train is known only when every line has one.
  const everyLineTimed = (nearest.lines ?? []).every(({ id }) =>
    !id || disruption.closedLineIds.has(id) || trains.some((train) => train.lineId === id));
  const summary = computeLastPintDecision({
    minutesUntilLastTrain: final ? (Date.parse(final.leaveByIso) - nowInstant.getTime()) / 60_000 + walkMinutesEstimate : null,
    walkMinutesEstimate,
    stationName: nearest.commonName ?? "Nearest station",
    lineNames: lines.map((l) => l.name ?? (l.id as string)),
    disruptionOnNeededLine: lineIds.some((id) => disruption.affectedLineIds.has(id)),
    disruptionSummary: disruption.summary,
    destinationLabel,
    // TfL supplied the station. A disruption can still warrant a warning
    // without a last-train time. Only departures[].live identifies predictions.
    live: true,
    now: nowInstant,
  });
  const decision = decisionAt(
    { ...summary, ...(final ? { leaveBys } : {}), ...(everyLineTimed ? {} : { finalLeaveByIso: null }) },
    nowInstant,
  );

  const result: LastTrainResult = {
    station: {
      id: nearest.id,
      name: nearest.commonName ?? "Nearest station",
      distanceM: Math.round(nearest.distance ?? 0),
    },
    trains,
    departures,
    // TfL answered and publishes no last train for these lines. No check failed, so no decision claims one.
    ...(decision.decision === "live_data_unavailable" && lines.length > 0 && copies.every((copy) => copy.noneToday) && disruption !== STATUS_UNAVAILABLE
      ? { walkMinutes: walkMinutesEstimate }
      : { decision }),
    nearestPubs,
    generatedAt: new Date().toISOString(),
    walkBasis,
  };
  return forCurrentService(json(result));
  } finally {
    clearTimeout(routeTimer);
  }
}
