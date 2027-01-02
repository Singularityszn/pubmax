// Map and Work spots read these inputs without loading the planner.
import { DAY_MS } from "@/lib/dayMs";
import { londonOffsetMs, londonWallParts, type LondonWallParts } from "@/lib/londonWallTime";

export type LondonDateTimeParts = Omit<LondonWallParts, "second">;

/** The one reader of a London datetime-local value: its wall-clock fields, or null. */
export function parseLondonInput(value: string): LondonDateTimeParts | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const parts = {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
    hour: Number(match[4]),
    minute: Number(match[5]),
  };
  const calendarCheck = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
  if (
    calendarCheck.getUTCFullYear() !== parts.year
    || calendarCheck.getUTCMonth() !== parts.month - 1
    || calendarCheck.getUTCDate() !== parts.day
    || parts.hour > 23
    || parts.minute > 59
  ) return null;
  return parts;
}

function londonCandidates(value: string): number[] {
  const parts = parseLondonInput(value);
  if (!parts) return [];
  const wallTimeAsUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
  );
  const sampleOffsets = new Set(
    [-48, -24, 0, 24, 48].map((hours) => londonOffsetMs(new Date(wallTimeAsUtc + hours * 60 * 60 * 1000))),
  );
  return [...sampleOffsets]
    .map((offset) => wallTimeAsUtc - offset)
    .filter((candidate) => {
      const rendered = londonWallParts(new Date(candidate));
      return rendered.year === parts.year
        && rendered.month === parts.month
        && rendered.day === parts.day
        && rendered.hour === parts.hour
        && rendered.minute === parts.minute;
    })
    .filter((candidate, index, all) => all.indexOf(candidate) === index)
    .sort((left, right) => left - right);
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function londonInput(parts: LondonDateTimeParts): string {
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}T${pad2(parts.hour)}:${pad2(parts.minute)}`;
}

/** Convert a London wall-clock input to an exact instant, rejecting DST gaps. */
export function londonDateTimeInputToIso(value: string, after?: Date): string | null {
  const candidates = londonCandidates(value);
  const chosen = after ? candidates.find((candidate) => candidate > after.getTime()) : candidates[0];
  return chosen === undefined ? null : new Date(chosen).toISOString();
}

/** Render an exact instant as the value expected by a London datetime-local input. */
export function londonDateTimeInputFromIso(value: string): string | null {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return null;
  return londonInput(londonWallParts(new Date(timestamp)));
}

/** A night out in London runs until this hour, so an early-hours time belongs to the evening before. */
export const LONDON_NIGHT_ENDS_HOUR = 5;

export function londonNightOf(parts: LondonDateTimeParts): number {
  return Date.UTC(parts.year, parts.month - 1, parts.day) - (parts.hour < LONDON_NIGHT_ENDS_HOUR ? DAY_MS : 0);
}

/**
 * Where a London datetime-local value falls against the night out running now:
 * how many nights ahead it is, the calendar day of its night (a UTC midnight),
 * and whether the time has already passed. Past is the lock's own reading of
 * the time (`londonDateTimeInputToIso` after now), so a repeated hour when the
 * clocks go back is past only when the lock would refuse it. Null when it is
 * not a real London time.
 */
export function londonNightsAhead(
  value: string,
  now = new Date(),
): { nights: number; night: Date; past: boolean } | null {
  const parts = parseLondonInput(value);
  if (!parts || !londonDateTimeInputToIso(value)) return null;
  const night = londonNightOf(parts);
  return {
    nights: Math.round((night - londonNightOf(londonWallParts(now))) / DAY_MS),
    night: new Date(night),
    past: londonDateTimeInputToIso(value, now) === null,
  };
}
