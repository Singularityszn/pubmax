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
//  1. Nearest station: TfL Unified API `GET /StopPoint?lat&lon&stopTypes&radius&modes`
//     returns stations nearest-first, each with the lines that serve it.
//  2. Per line (capped at LINE_CAP to respect the ~50 req/min keyless rate limit):
//     - Last train: `GET /Line/{lineId}/Timetable/{stationId}` → today's day-type
//       schedule's `lastJourney`. TfL's plain timetable call sometimes returns a
//       *disambiguation* (Brixton→Walthamstow vs the reverse) instead of a
//       timetable; when it does we follow the offered direction URIs and merge
//       their schedules. Hours roll past 24 for after-midnight / Night Tube
//       services. formatLastJourney handles that.
//     - The live request uses departure predictions from
//       `GET /StopPoint/{id}/Arrivals` with a timetable fallback per line.
//       The stable scope skips Arrivals and the decision so the card can
//       prefetch scheduled times.
//  3. Pick the LATEST lastJourney across all matching schedules/routes for the line
//     (a station can host several branches; the drinker cares about the last one).
//  4. Both scopes use `GET /Line/{ids}/Status` to exclude reported closures
//     and suspensions. `tflTimetableApplies` determines whether the normal
//     timetable covers the service day.
//  5. Decision: computeLastPintDecision (lib/tfl.ts, pure + unit tested) combines
//     the last train, a haversine walk estimate, a fixed buffer and disruption
//     state into one of the five pub-native states.
//  6. Nearest pubs: haversine (lib/haversine.ts) against the bundled venue index,
//     sorted by distance to the station, top 3 with id/name/price.
//
// If the station lookup fails, the route returns HTTP 200 with an `error`
// and no times. It can still name a station from the local map.

import { clockMinutes } from "@/lib/clock";
import { publicApiError } from "@/lib/apiError";
import {
  computeLastPintDecision,
  formatLastJourney,
  isDailyScheduleName,
  lineColour,
  matchesDayType,
  minutesUntilDeparture,
  SERVICE_DAY_ROLLBACK_HOUR,
  serviceDayTypeForDate,
  walkMinutesForKm,
  type DayType,
  type LastTrain,
  type LastTrainResult,
  type NearestPub,
  type NextDepartures,
  type WalkBasis,
} from "@/lib/tfl";
import { CITIES, pointInCityBounds } from "@/lib/cities";
import { coarsenViewerPoint } from "@/lib/geo";
import { haversineKm } from "@/lib/haversine";
import { londonWallClockDate } from "@/lib/londonWallTime";
import { isLastRideLimited } from "@/lib/lastRideRateLimit";
import { cachedStableValue } from "@/lib/stableValueCache.server";
import { nearestStaticStation } from "@/lib/staticStations";
import { chooseByStreetWalk, streetWalkMetres } from "@/lib/stationWalkAccess";
import { tflFetch, tflGet } from "@/lib/tflClient.server";
import {
  dailyTimetableDay,
  dailyTimetableIsFor,
  dailyTimetablePath,
  type DailyTimetableDay,
} from "@/lib/tflDailyTimetable";
import { closureReachesLastTrains, lineStatusesFromBody } from "@/lib/tflDisruption";
import { isTflLineDisruption } from "@/lib/tflLineStatus";
import { HOLIDAY_TIMETABLE_NOTE, tflTimetableApplies } from "@/lib/tflTimetableDays";
import { peekPricedVenues } from "@/lib/venuePriceIndex";
import {
  awaitCachedValueForRequest,
  LAST_TRAIN_SHARED_PRODUCER_TIMEOUT_MS,
  runSharedProducer,
} from "@/lib/lastTrainStableCache.server";
import { lastTrainServiceRank } from "@/lib/tonightGetHome";

const STATION_RADIUS_M = 1500;
// Broad coverage: metro + national-rail stations, across the modes a Londoner
// heading home actually uses. modes narrows StopPoint results to real options.
const STOP_TYPES = "NaptanMetroStation,NaptanRailStation";
const MODES = "tube,dlr,elizabeth-line,overground";
// Cap the timetable fan-out so a busy interchange (many lines) can't blow the
// keyless rate limit; four lines is plenty for a "head home" glance.
const LINE_CAP = 4;

// TfL lists stations nearest first along the straight line. The route keeps
// the first few so lib/stationWalkAccess can pick the shortest street walk
// among them; the answer is still one station.
const STATION_CANDIDATES = 5;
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
type StopPointResponse = { stopPoints?: StopPoint[] };

// TfL sends hour/minute as strings ("24", "34"); coerce defensively.
type KnownJourney = { hour?: number | string; minute?: number | string };
type Schedule = { name?: string; lastJourney?: KnownJourney };
type Route = { schedules?: Schedule[] };
type DisambiguationOption = { uri?: string };
type TimetableResponse = {
  timetable?: { routes?: Route[] };
  disambiguation?: { disambiguationOptions?: DisambiguationOption[] };
};

const STATION_CACHE_TTL_MS = 30 * 60_000;
const TIMETABLE_CACHE_TTL_MS = 6 * 60 * 60_000;
// Long enough for the stable read and the live read of one card to share a call.
const STATUS_CACHE_TTL_MS = 60_000;

// The card has a useful static station fallback, so a stalled TfL request must
// not occupy the browser or a serverless function for the platform timeout.
// This is an upstream-response budget, not an end-to-end SLO: local response
// work and the rate limiter still sit outside it. Keep completed reads at
// the deadline. A missing status alone does not invalidate the timetable.
const LAST_TRAIN_ROUTE_BUDGET_MS = 1_800;

async function nearestStation(
  lat: number,
  lng: number,
  signal?: AbortSignal,
): Promise<StopPoint | null> {
  if (signal?.aborted) return null;
  const egressPoint = coarsenViewerPoint({ lat, lng });
  const key = `${egressPoint.lat.toFixed(3)}:${egressPoint.lng.toFixed(3)}`;
  const producer = cachedStableValue(
    "stations",
    key,
    STATION_CACHE_TTL_MS,
    () => runSharedProducer(async (signal) => {
      const stopUrl =
        `/StopPoint?lat=${egressPoint.lat}&lon=${egressPoint.lng}` +
        `&stopTypes=${STOP_TYPES}&radius=${STATION_RADIUS_M}&modes=${MODES}`;
      const stops = await tflGet<StopPointResponse>(stopUrl, {
        retries: 0,
        timeoutMs: LAST_TRAIN_SHARED_PRODUCER_TIMEOUT_MS,
        signal,
      });
      return (stops?.stopPoints ?? []).filter((stop) => Boolean(stop.id)).slice(0, STATION_CANDIDATES);
    }),
    (stations) => stations.length > 0,
  );
  const candidates = await awaitCachedValueForRequest(producer, signal, []);
  return chooseByStreetWalk({ lat, lng }, candidates);
}

// TfL Arrivals: one entry per vehicle currently predicted for this stop.
type ArrivalPrediction = {
  lineId?: string;
  lineName?: string;
  timeToStation?: number; // seconds from now
  expectedArrival?: string; // ISO
};

function toInt(value: number | string | undefined): number | null {
  if (value === undefined) return null;
  const n = typeof value === "string" ? Number.parseInt(value, 10) : value;
  return Number.isFinite(n) ? n : null;
}

// Total minutes-since-midnight of a lastJourney, used only to pick the LATEST one.
// After-midnight hours (>=24) sort naturally after evening times, which is exactly
// what we want ("the last train" is the one with the largest hour:minute).
function journeyRank(j: KnownJourney): number | null {
  const hour = toInt(j.hour);
  const minute = toInt(j.minute);
  if (hour === null || minute === null) return null;
  return hour * 60 + minute;
}

// Gather every schedule from a timetable response. If TfL handed back a
// disambiguation (no routes, but direction options), follow each offered URI and
// merge the schedules it yields. Bounded: at most the options TfL lists (2 for a
// two-terminus line).
async function collectSchedules(
  lineId: string,
  stationId: string,
  signal?: AbortSignal,
): Promise<Schedule[]> {
  if (signal?.aborted) return [];
  const day = dailyTimetableDay(new Date());
  const key = `${lineId}:${stationId}:${day.key}`;
  const producer = cachedStableValue(
    "timetables",
    key,
    TIMETABLE_CACHE_TTL_MS,
    () => runSharedProducer(async (signal) => {
      const direct = await timetableForDay(
        `/Line/${encodeURIComponent(lineId)}/Timetable/${encodeURIComponent(stationId)}`,
        day,
        signal,
      );
      if (!direct) return [];
      return mergeTimetableSchedules(direct, (uri) => timetableForDay(uri, day, signal));
    }),
    (schedules) => schedules.length > 0,
  );
  return awaitCachedValueForRequest(producer, signal, []);
}

// One timetable read, at the address every TfL client shares. A "Daily"
// schedule stays only when TfL built the answer for this service day: a copy
// from the day before holds a last train that may not run tonight. Only then
// does a second read ask at the day's own address, which TfL builds new.
async function timetableForDay(
  path: string,
  day: DailyTimetableDay,
  signal: AbortSignal,
): Promise<TimetableResponse | null> {
  const read = (address: string) => tflFetch<TimetableResponse>(address, {
    retries: 0,
    timeoutMs: LAST_TRAIN_SHARED_PRODUCER_TIMEOUT_MS,
    signal,
  });
  const dailySchedulesAreUsable = (outcome: { data: TimetableResponse; ageSeconds?: number }) =>
    dailyTimetableIsFor(day, outcome.ageSeconds, Date.now())
    || !outcome.data.timetable?.routes?.some((route) => route.schedules?.some((schedule) => isDailyScheduleName(schedule.name)));

  let outcome = await read(path);
  if (!outcome.ok) return null;
  if (dailySchedulesAreUsable(outcome)) return outcome.data;
  const dayPath = dailyTimetablePath(path, day, Date.now());
  if (dayPath !== path) {
    const forDay = await read(dayPath);
    if (forDay.ok) outcome = forDay;
    if (dailySchedulesAreUsable(outcome)) return outcome.data;
  }
  const routes = outcome.data.timetable?.routes?.map((route) => ({
    schedules: route.schedules?.filter((schedule) => !isDailyScheduleName(schedule.name)),
  }));
  return routes ? { ...outcome.data, timetable: { routes } } : outcome.data;
}

export async function mergeTimetableSchedules(
  direct: TimetableResponse,
  resolveOption: (uri: string) => Promise<TimetableResponse | null>,
): Promise<Schedule[]> {
  const routes = direct.timetable?.routes ?? [];
  if (routes.length > 0) return routes.flatMap((route) => route.schedules ?? []);

  const options = (direct.disambiguation?.disambiguationOptions ?? []).filter(
    (option): option is DisambiguationOption & { uri: string } => Boolean(option.uri),
  );
  const resolvedOptions = await Promise.all(options.map((option) => resolveOption(option.uri)));
  const schedules: Schedule[] = [];
  for (const resolved of resolvedOptions) {
    for (const route of resolved?.timetable?.routes ?? []) {
      schedules.push(...(route.schedules ?? []));
    }
  }
  return schedules;
}

export function latestJourneyForDay(
  schedules: Schedule[],
  dayType: DayType,
): KnownJourney | null {
  let best: KnownJourney | null = null;
  let bestRank = -Infinity;
  for (const schedule of schedules) {
    if (!schedule.name || !matchesDayType(schedule.name, dayType)) continue;
    if (!schedule.lastJourney) continue;
    const rank = journeyRank(schedule.lastJourney);
    if (rank === null) continue;
    if (rank > bestRank) {
      bestRank = rank;
      best = schedule.lastJourney;
    }
  }
  return best;
}

// The latest lastJourney for one line at one station on today's day-type, formatted
// for the card. Returns null if the line has no schedule matching today (or TfL
// failed for it). The caller simply omits that line.
async function lastTrainForLine(
  lineId: string,
  lineName: string,
  stationId: string,
  dayType: DayType,
  signal?: AbortSignal,
): Promise<LastTrain | null> {
  const schedules = await collectSchedules(lineId, stationId, signal);

  const best = latestJourneyForDay(schedules, dayType);
  if (!best) return null;

  const hour = toInt(best.hour);
  const minute = toInt(best.minute);
  if (hour === null || minute === null) return null;

  const { clock, pastMidnight } = formatLastJourney({ hour, minute });
  return { lineId, lineName, colour: lineColour(lineId), clock, pastMidnight, serviceHour: hour };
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

async function nextDeparturesForLine(
  lineId: string,
  stationId: string,
  signal?: AbortSignal,
): Promise<{ clock: string }[]> {
  const arrivals = await tflGet<ArrivalPrediction[]>(
    `/StopPoint/${encodeURIComponent(stationId)}/Arrivals`,
    { signal },
  );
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
  const chosen = ranked
    .filter((r) => r >= nowMinutes)
    .sort((a, b) => a - b)
    .slice(0, DEPARTURES_PER_LINE);
  return chosen.map((rank) => {
    const { clock } = formatLastJourney({ hour: Math.floor(rank / 60), minute: rank % 60 });
    return { clock };
  });
}

// Missing predictions alone do not indicate a disruption.
async function departuresForLine(
  lineId: string,
  lineName: string,
  stationId: string,
  dayType: DayType,
  nowMinutes: number,
  signal?: AbortSignal,
  hasTimetable = true,
): Promise<NextDepartures> {
  const live = await nextDeparturesForLine(lineId, stationId, signal);
  if (live.length > 0 || !hasTimetable) {
    return {
      lineId,
      lineName,
      colour: lineColour(lineId),
      times: live.map((l) => l.clock),
      live: true,
    };
  }
  return scheduledDeparturesForLine(lineId, lineName, stationId, dayType, nowMinutes, signal);
}

async function scheduledDeparturesForLine(
  lineId: string,
  lineName: string,
  stationId: string,
  dayType: DayType,
  nowMinutes: number,
  signal?: AbortSignal,
): Promise<NextDepartures> {
  const schedules = await collectSchedules(lineId, stationId, signal);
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
  summary: string | null;
  affectedLineIds: ReadonlySet<string>;
  /** Lines whose normal timetable cannot be used. */
  closedLineIds: ReadonlySet<string>;
  /** Lines that TfL reports closed at this moment. */
  closedNowLineIds: ReadonlySet<string>;
};
const STATUS_UNAVAILABLE: LineDisruptions = {
  summary: null,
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
    ids,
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

export function summarizeLineStatuses(body: unknown, now: Date): LineDisruptions {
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
      if (!description) continue;
      hasStatus = true;
      if (!isTflLineDisruption(description, now)) continue;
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
  return { summary: notes.length > 0 ? notes.join(" · ") : null, affectedLineIds, closedLineIds, closedNowLineIds };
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

export function stableCacheControl(londonWall: Date): string {
  const rolloverMinutes = MINUTES_PER_DAY + SERVICE_DAY_ROLLBACK_HOUR * 60;
  const untilRollover =
    (rolloverMinutes - serviceFrameNowMinutes(londonWall)) * 60 - londonWall.getSeconds();
  const maxAge = Math.min(STABLE_SHARED_MAX_AGE_S, untilRollover);
  if (maxAge <= 0) return "no-store";
  const swr = Math.min(STABLE_STALE_WHILE_REVALIDATE_S, untilRollover - maxAge);
  return swr > 0
    ? `public, s-maxage=${maxAge}, stale-while-revalidate=${swr}`
    : `public, s-maxage=${maxAge}`;
}

function json(
  body: unknown,
  opts: { status?: number; cacheControl?: string } = {},
): Response {
  const { status = 200, cacheControl = "no-store" } = opts;
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": cacheControl,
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

  // 1) Keep station fallbacks out of shared HTTP caches so the next request can retry TfL.
  const nearest = await nearestStation(lat, lng, routeController.signal);
  if (!nearest?.id) {
    const staticStation = nearestStaticStation(lat, lng);
    if (staticStation) {
      const walkMinutesEstimate = walkMinutesForKm(staticStation.distanceKm);
      // Optional venue context is cache-only. A cold dataset read must never
      // start inside this bounded response path.
      const nearestPubs = nearestPubsToStation(staticStation.lat, staticStation.lon);
      const decision = computeLastPintDecision({
        minutesUntilLastTrain: null,
        walkMinutesEstimate,
        stationName: staticStation.name,
        lineNames: staticStation.lines,
        disruptionOnNeededLine: false,
        destinationLabel,
        live: false,
      });
      return json({
        error:
          "Couldn't reach TfL just now. Showing the nearest known station from our map. Check live times before you head out.",
        station: {
          id: staticStation.id,
          name: staticStation.name,
          distanceM: Math.round(staticStation.distanceM),
        },
        trains: [],
        departures: [],
        ...(stableOnly ? {} : { decision }),
        nearestPubs,
        generatedAt: new Date().toISOString(),
        staticFallback: true,
      });
    }

    const decision = computeLastPintDecision({
      minutesUntilLastTrain: null,
      walkMinutesEstimate: 0,
      stationName: "Nearest station",
      lineNames: [],
      disruptionOnNeededLine: false,
      destinationLabel,
      live: false,
    });
    return json({
      error: "Couldn't reach TfL just now. Check before you head out.",
      station: null,
      trains: [],
      departures: [],
      ...(stableOnly ? {} : { decision }),
      nearestPubs: [],
      generatedAt: new Date().toISOString(),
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
  const seen = new Set<string>();
  const lines: StopPointLine[] = [];
  for (const line of nearest.lines ?? []) {
    if (!line.id || seen.has(line.id)) continue;
    seen.add(line.id);
    lines.push(line);
    if (lines.length >= LINE_CAP) break;
  }
  const lineIds = lines.map((l) => l.id as string);
  const untimed = linesWithoutTimetable(nearest);
  const timedLines = lines.filter((line) => !untimed.has(line.id as string));

  const [lastTrainResults, departureResults, status] = await Promise.all([
    Promise.all(
        timedLines.map((line) =>
        lastTrainForLine(
          line.id as string,
          line.name ?? (line.id as string),
          nearest.id as string,
          dayType,
          routeController.signal,
        ),
      ),
    ),
    Promise.all(
      (stableOnly ? timedLines : lines).map((line) =>
        stableOnly
          ? scheduledDeparturesForLine(
              line.id as string,
              line.name ?? (line.id as string),
              nearest.id as string,
              dayType,
              serviceNowMinutes,
              routeController.signal,
            )
          : departuresForLine(
              line.id as string,
              line.name ?? (line.id as string),
              nearest.id as string,
              dayType,
              serviceNowMinutes,
              routeController.signal,
              !untimed.has(line.id as string),
            ),
      ),
    ),
    lineDisruptions(lineIds, nowInstant, routeController.signal),
  ]);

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

  if (stableOnly) {
    return json(
      {
        station: {
          id: nearest.id,
          name: nearest.commonName ?? "Nearest station",
          distanceM: Math.round(nearest.distance ?? 0),
        },
        trains,
        departures,
        nearestPubs,
        generatedAt: new Date().toISOString(),
      },
      { cacheControl: trains.length > 0 ? stableCacheControl(now) : "no-store" },
    );
  }

  const { walkMinutesEstimate, walkBasis } = walkToStation({ lat, lng }, nearest);

  // Minutes until the last train that matters: the LATEST across all resolved
  // lines (any one of them gets the drinker home), measured from "now" by ACTUAL
  // clock time (C2). minutesUntilDeparture wraps a past-midnight train forward
  // only while we're still in the evening. A train that has already left tonight
  // reads negative (departed/withdrawn), never ~24h ahead.
  let minutesUntilLastTrain: number | null = null;
  for (const t of trains) {
    const mins = minutesUntilDeparture(
      clockMinutes(t.clock),
      t.pastMidnight,
      nowMinutes,
      nowInstant,
      t.serviceHour,
    );
    if (minutesUntilLastTrain === null || mins > minutesUntilLastTrain) minutesUntilLastTrain = mins;
  }

  const decision = computeLastPintDecision({
    minutesUntilLastTrain,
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

  const result: LastTrainResult = {
    station: {
      id: nearest.id,
      name: nearest.commonName ?? "Nearest station",
      distanceM: Math.round(nearest.distance ?? 0),
    },
    trains,
    departures,
    // TfL answered and publishes no last train for these lines. No check failed, so no decision claims one.
    ...(decision.decision === "live_data_unavailable" && lines.length > 0 && timedLines.length === 0 && disruption !== STATUS_UNAVAILABLE
      ? { walkMinutes: walkMinutesEstimate }
      : { decision }),
    nearestPubs,
    generatedAt: new Date().toISOString(),
    walkBasis,
  };
  return json(result);
  } finally {
    clearTimeout(routeTimer);
  }
}
