// London wall-clock inputs and exact instants. The map reads this file on its first view,
// so it must not import the planner (lib/planIntake.ts brings about 49 KB of it).
import { DAY_MS } from "@/lib/dayMs";

const LONDON_TIME_ZONE = "Europe/London";

export type LondonDateTimeParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
};

const londonFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: LONDON_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

export function londonParts(date: Date): LondonDateTimeParts & { second: number } {
  const values = Object.fromEntries(
    londonFormatter.formatToParts(date)
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, Number(part.value)]),
  );
  return {
    year: values.year ?? 0,
    month: values.month ?? 0,
    day: values.day ?? 0,
    hour: values.hour ?? 0,
    minute: values.minute ?? 0,
    second: values.second ?? 0,
  };
}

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

function londonOffsetMs(instantMs: number): number {
  const parts = londonParts(new Date(instantMs));
  const renderedAsUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  return renderedAsUtc - Math.floor(instantMs / 1000) * 1000;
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
    [-48, -24, 0, 24, 48].map((hours) => londonOffsetMs(wallTimeAsUtc + hours * 60 * 60 * 1000)),
  );
  return [...sampleOffsets]
    .map((offset) => wallTimeAsUtc - offset)
    .filter((candidate) => {
      const rendered = londonParts(new Date(candidate));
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
  const preferred = after ? candidates.find((candidate) => candidate > after.getTime()) : candidates[0];
  const chosen = preferred;
  return chosen === undefined ? null : new Date(chosen).toISOString();
}

/** Render an exact instant as the value expected by a London datetime-local input. */
export function londonDateTimeInputFromIso(value: string): string | null {
  const timestamp = Date.parse(value);
  if (!Number.isFinite(timestamp)) return null;
  return londonInput(londonParts(new Date(timestamp)));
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
    nights: Math.round((night - londonNightOf(londonParts(now))) / DAY_MS),
    night: new Date(night),
    past: londonDateTimeInputToIso(value, now) === null,
  };
}
