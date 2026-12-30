import "server-only";

// Reads one TfL line timetable for a station. lib/lastTrain.server.ts owns the
// cache and the choice of the last train.

import { LAST_TRAIN_SHARED_PRODUCER_TIMEOUT_MS } from "@/lib/lastTrainStableCache.server";
import { isDailyScheduleName, SERVICE_DAY_ROLLBACK_HOUR } from "@/lib/tfl";
import { tflFetch } from "@/lib/tflClient.server";
import {
  dailyTimetableIsFor,
  dailyTimetablePath,
  type DailyTimetableDay,
} from "@/lib/tflDailyTimetable";

// TfL sends hour/minute as strings ("24", "34"); coerce defensively.
export type KnownJourney = { hour?: number | string; minute?: number | string };
/** `direction` is the direction of travel that the schedule's trains take from the station. */
export type Schedule = { name?: string; lastJourney?: KnownJourney; direction?: string };
type Route = { schedules?: Schedule[] };
type DisambiguationOption = { uri?: string };
type TimetableResponse = {
  direction?: string;
  timetable?: { routes?: Route[] };
  disambiguation?: { disambiguationOptions?: DisambiguationOption[] };
};

function toInt(value: number | string | undefined): number | null {
  const n = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  return typeof n === "number" && Number.isSafeInteger(n) && n >= 0 ? n : null;
}

// Total minutes-since-midnight of a lastJourney, used only to order journeys.
// After-midnight hours (>=24) sort naturally after evening times, which is exactly
// what we want (a direction's last train has the largest hour:minute).
export function journeyRank(j: KnownJourney): number | null {
  const hour = toInt(j.hour);
  const minute = toInt(j.minute);
  if (hour === null || hour >= 24 + SERVICE_DAY_ROLLBACK_HOUR || minute === null || minute >= 60) return null;
  return hour * 60 + minute;
}

/**
 * `settled`: the answer is whole and TfL did not build it before today, or it only
 * lists the addresses to read. No other answer can show that today has no last train.
 */
type TimetableAnswer = TimetableResponse & { settled: boolean };

// One timetable read, at the address every TfL client shares. A "Daily"
// schedule stays only when TfL built the answer for this service day: a copy
// from the day before holds a last train that may not run tonight. Only then
// does a second read ask at the day's own address, which TfL builds new.
// A copy from the day before with no time for today gets the same second read.
export async function timetableForDay(
  path: string,
  day: DailyTimetableDay,
  canHoldLastTrain: (schedules: Schedule[]) => boolean,
  signal: AbortSignal,
): Promise<TimetableAnswer | null> {
  const read = (address: string) => tflFetch<TimetableResponse>(address, {
    retries: 0,
    timeoutMs: LAST_TRAIN_SHARED_PRODUCER_TIMEOUT_MS,
    signal,
  });
  type Read = { data: TimetableResponse; ageSeconds?: number };
  const schedulesOf = ({ data }: Read) => (data.timetable?.routes ?? []).flatMap((route) => route.schedules ?? []);
  const dailySchedulesAreUsable = (outcome: Read) =>
    dailyTimetableIsFor(day, outcome.ageSeconds, Date.now())
    || !schedulesOf(outcome).some((schedule) => isDailyScheduleName(schedule.name));
  const listsAddresses = ({ data }: Read) => Boolean(data.disambiguation?.disambiguationOptions?.length);
  const builtBeforeToday = ({ ageSeconds }: Read) =>
    ageSeconds !== undefined && Date.now() - ageSeconds * 1_000 < day.builtFrom;
  const usable = (outcome: Read) =>
    dailySchedulesAreUsable(outcome)
    && (listsAddresses(outcome) || !builtBeforeToday(outcome) || canHoldLastTrain(schedulesOf(outcome)));
  const answer = (outcome: Read): TimetableAnswer => {
    const routes = outcome.data.timetable?.routes ?? [];
    const whole = routes.length > 0 && routes.every((route) => route.schedules?.length);
    const settled = whole && outcome.ageSeconds !== undefined && !builtBeforeToday(outcome);
    return { ...outcome.data, settled: settled || listsAddresses(outcome) };
  };

  let outcome = await read(path);
  if (!outcome.ok) return null;
  if (usable(outcome)) return answer(outcome);
  const dayPath = dailyTimetablePath(path, day, Date.now());
  if (dayPath !== path) {
    const forDay = await read(dayPath);
    if (forDay.ok) outcome = forDay;
    if (usable(outcome)) return answer(outcome);
  }
  const routes = outcome.data.timetable?.routes?.map((route) => ({
    schedules: route.schedules?.filter((schedule) => !isDailyScheduleName(schedule.name)),
  }));
  return { ...outcome.data, ...(routes ? { timetable: { routes } } : {}), settled: false };
}

// Every schedule keeps its direction of travel. TfL names it on the answer.
// An answer with no name counts as a direction of its own, so the caller never
// takes two directions for one.
export async function mergeTimetableSchedules(
  direct: TimetableResponse,
  resolveOption: (uri: string) => Promise<TimetableResponse | null>,
): Promise<Schedule[]> {
  const inDirection = (answer: TimetableResponse | null, fallback: string): Schedule[] =>
    (answer?.timetable?.routes ?? []).flatMap((route) =>
      (route.schedules ?? []).map((schedule) => ({ ...schedule, direction: answer?.direction ?? fallback })),
    );
  if ((direct.timetable?.routes ?? []).length > 0) return inDirection(direct, "");

  // TfL lists each direction's address several times. Each is read once.
  const uris = [...new Set((direct.disambiguation?.disambiguationOptions ?? []).flatMap((option) => option.uri || []))];
  const resolvedOptions = await Promise.all(uris.map((uri) => resolveOption(uri)));
  const directions = resolvedOptions.map((resolved, index) => inDirection(resolved, uris[index]!));
  // A direction with no answer leaves the earliest last train unknown. The line gets no time.
  return directions.some((schedules) => schedules.length === 0) ? [] : directions.flat();
}
