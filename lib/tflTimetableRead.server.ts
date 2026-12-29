import "server-only";

// Reads one TfL line timetable for a station. lib/lastTrain.server.ts owns the
// cache and the choice of the last train.

import { LAST_TRAIN_SHARED_PRODUCER_TIMEOUT_MS } from "@/lib/lastTrainStableCache.server";
import { isDailyScheduleName } from "@/lib/tfl";
import { tflFetch } from "@/lib/tflClient.server";
import {
  dailyTimetableIsFor,
  dailyTimetablePath,
  type DailyTimetableDay,
} from "@/lib/tflDailyTimetable";

// TfL sends hour/minute as strings ("24", "34"); coerce defensively.
export type KnownJourney = { hour?: number | string; minute?: number | string };
export type Schedule = { name?: string; lastJourney?: KnownJourney };
type Route = { schedules?: Schedule[] };
type DisambiguationOption = { uri?: string };
type TimetableResponse = {
  timetable?: { routes?: Route[] };
  disambiguation?: { disambiguationOptions?: DisambiguationOption[] };
};

// One timetable read, at the address every TfL client shares. A "Daily"
// schedule stays only when TfL built the answer for this service day: a copy
// from the day before holds a last train that may not run tonight. Only then
// does a second read ask at the day's own address, which TfL builds new.
export async function timetableForDay(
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
  // TfL lists each direction's address several times. Each is read once.
  const reads = new Map<string, Promise<TimetableResponse | null>>();
  for (const { uri } of options) if (!reads.has(uri)) reads.set(uri, resolveOption(uri));
  const resolvedOptions = await Promise.all(options.map((option) => reads.get(option.uri)));
  const schedules: Schedule[] = [];
  for (const resolved of resolvedOptions) {
    for (const route of resolved?.timetable?.routes ?? []) {
      schedules.push(...(route.schedules ?? []));
    }
  }
  return schedules;
}
