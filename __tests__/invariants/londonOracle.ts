/**
 * The London clock and the England and Wales bank holidays by arithmetic alone.
 * Nothing here reads Intl, the host time zone or a table in `lib/`, so a test can
 * hold the production readers against a second, independent answer.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export type Wall = { year: number; month: number; day: number; hour: number; minute: number; weekday: number };

/** 01:00 UTC on the last Sunday of a month: the instant the United Kingdom changes its clocks. */
function lastSundayChange(year: number, monthIndex: number): number {
  const lastDay = new Date(Date.UTC(year, monthIndex + 1, 0));
  return Date.UTC(year, monthIndex, lastDay.getUTCDate() - lastDay.getUTCDay(), 1);
}

export function summerTimeStarts(year: number): number {
  return lastSundayChange(year, 2);
}

export function summerTimeEnds(year: number): number {
  return lastSundayChange(year, 9);
}

function isSummerTime(instant: number): boolean {
  const year = new Date(instant).getUTCFullYear();
  return instant >= summerTimeStarts(year) && instant < summerTimeEnds(year);
}

function wallOfUtcFields(date: Date): Wall {
  return {
    year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate(),
    hour: date.getUTCHours(), minute: date.getUTCMinutes(), weekday: date.getUTCDay(),
  };
}

/** The London wall clock at an instant, to the minute. */
export function londonWall(instant: number): Wall {
  const minute = Math.floor(instant / MINUTE) * MINUTE;
  return wallOfUtcFields(new Date(minute + (isSummerTime(instant) ? HOUR : 0)));
}

/** The London wall time `minutes` after the start of a calendar day. Past 1440 runs into the next day. */
export function wallOn(ymd: string, minutes: number): Wall {
  return wallOfUtcFields(new Date(Date.parse(`${ymd}T00:00:00Z`) + minutes * MINUTE));
}

export function ymdOf(wall: Pick<Wall, "year" | "month" | "day">): string {
  return new Date(Date.UTC(wall.year, wall.month - 1, wall.day)).toISOString().slice(0, 10);
}

/** Every instant at which London shows this wall time: one, two in the repeated hour, none in the missing hour. */
export function instantOfWall(wall: Wall): number[] {
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  return [asUtc - HOUR, asUtc].filter((candidate) => {
    const shown = londonWall(candidate);
    return shown.day === wall.day && shown.hour === wall.hour && shown.minute === wall.minute && shown.month === wall.month;
  });
}

/**
 * The first instant at which the London clock reads this wall time or has passed it.
 * A time in the missing hour is passed at the change itself, when 00:59 becomes 02:00.
 */
export function firstInstantAtOrAfterWall(wall: Wall): number {
  const candidates = instantOfWall(wall);
  return candidates.length > 0 ? Math.min(...candidates) : summerTimeStarts(wall.year);
}

/** The first instant after `now` at which the London clock reads `clock` ("HH:MM") or has passed it. */
export function nextInstantOfClock(now: number, clock: string): number {
  const [hour = 0, minute = 0] = clock.split(":").map(Number);
  const today = ymdOf(londonWall(now));
  for (let offset = 0; offset < 3; offset += 1) {
    const at = firstInstantAtOrAfterWall(wallOn(today, offset * 1440 + hour * 60 + minute));
    if (at > now) return at;
  }
  throw new Error(`no ${clock} after ${new Date(now).toISOString()}`);
}

/** The service day a wall time belongs to: the night runs to 04:00. */
export function serviceDayOf(wall: Wall): Wall {
  return wallOfUtcFields(new Date(Date.UTC(wall.year, wall.month - 1, wall.day - (wall.hour < 4 ? 1 : 0))));
}

/** A Date whose host-local fields read this wall time, as production hands one over. Null when the host clock skips it. */
export function hostWallDate(wall: Wall): Date | null {
  const date = new Date(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute);
  const same = date.getFullYear() === wall.year && date.getMonth() === wall.month - 1 && date.getDate() === wall.day
    && date.getHours() === wall.hour && date.getMinutes() === wall.minute;
  return same ? date : null;
}

export function eachHour(from: number, to: number): number[] {
  const instants: number[] = [];
  for (let instant = from; instant < to; instant += HOUR) instants.push(instant);
  return instants;
}

/** Every minute of a London calendar day: 1380 on a spring change day, 1500 on an autumn one. */
export function eachMinuteOfLondonDay(ymd: string): number[] {
  const from = firstInstantAtOrAfterWall(wallOn(ymd, 0));
  const to = firstInstantAtOrAfterWall(wallOn(ymd, 1440));
  const instants: number[] = [];
  for (let instant = from; instant < to; instant += MINUTE) instants.push(instant);
  return instants;
}

export const CLOCK_CHANGE_DAYS: readonly string[] = [2026, 2027, 2028].flatMap((year) => [
  new Date(summerTimeStarts(year)).toISOString().slice(0, 10),
  new Date(summerTimeEnds(year)).toISOString().slice(0, 10),
]);

/** The days TfL runs a reduced or no service whatever the bank holiday list says, as MM-DD. */
export const FESTIVE_DAYS_OFF: ReadonlySet<string> = new Set(["12-24", "12-25", "12-26", "01-01"]);

/** Easter Sunday by the anonymous Gregorian algorithm, as a UTC midnight. */
function easterSunday(year: number): number {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return Date.UTC(year, month - 1, day);
}

function mondayOnOrAfter(day: number): number {
  return day + ((8 - new Date(day).getUTCDay()) % 7) * DAY;
}

function lastMondayOf(year: number, monthIndex: number): number {
  const lastDay = Date.UTC(year, monthIndex + 1, 0);
  return lastDay - ((new Date(lastDay).getUTCDay() + 6) % 7) * DAY;
}

/**
 * England and Wales bank holidays from the statutory rule: a holiday that falls
 * on a weekend moves to the next weekday that is not already one.
 * Scotland and Northern Ireland differ (2 January, St Andrew's Day, St Patrick's Day, 12 July).
 */
export function bankHolidaysEnglandWales(year: number): string[] {
  const taken = new Set<number>();
  const substitute = (day: number): number => {
    let at = day;
    while ([0, 6].includes(new Date(at).getUTCDay()) || taken.has(at)) at += DAY;
    taken.add(at);
    return at;
  };
  const easter = easterSunday(year);
  const days = [
    substitute(Date.UTC(year, 0, 1)),
    easter - 2 * DAY,
    easter + DAY,
    mondayOnOrAfter(Date.UTC(year, 4, 1)),
    lastMondayOf(year, 4),
    lastMondayOf(year, 7),
    substitute(Date.UTC(year, 11, 25)),
    substitute(Date.UTC(year, 11, 26)),
  ];
  return days.map((day) => new Date(day).toISOString().slice(0, 10)).sort();
}
