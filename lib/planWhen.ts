// The London day and time used by the start field, Pal handoff and route labels.

import { NIGHT_AREAS } from "@/lib/nightAreas";
import { NIGHT_SERVICE_START_HOUR } from "@/lib/nightServiceHours";
import type { StoredPlanDraft } from "@/lib/planDraft";
import { LONDON_NIGHT_ENDS_HOUR, londonDateTimeInputFromIso, londonDateTimeInputToIso, londonNightsAhead, parseLondonInput } from "@/lib/planIntake";
import { MINUTES_AT_EACH_PUB, scheduleForStops, lastStopFinish } from "@/lib/planEventSchedule";

const DAY_CHOICES = 4;
const TIME_CHOICES = ["18:00", "19:00", "20:00", "21:00"] as const;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

export type PlanWhenChoice = { value: string; label: string; chosen: boolean; past: boolean };

function clock(hour: number, minute: number): string {
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve}:${String(minute).padStart(2, "0")} ${hour % 24 < 12 ? "am" : "pm"}`;
}

function dayWords(year: number, month: number, day: number): string {
  const date = new Date(Date.UTC(year, month - 1, day));
  return `${WEEKDAYS[date.getUTCDay()]} ${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]}`;
}

function londonToday(now: Date) {
  return parseLondonInput(londonDateTimeInputFromIso(now.toISOString()) ?? "");
}

/**
 * The word for a start on today's date. In the small hours last night is still
 * "tonight", so the evening to come is "This evening".
 */
function todayWord(startInput: string, now: Date): string {
  const hour = parseLondonInput(startInput)?.hour ?? NIGHT_SERVICE_START_HOUR;
  const nights = londonNightsAhead(startInput, now)?.nights ?? 0;
  if (hour >= LONDON_NIGHT_ENDS_HOUR && hour < NIGHT_SERVICE_START_HOUR) return "Today";
  return nights > 0 ? "This evening" : "Tonight";
}

/**
 * "Tonight, 7:00 pm", "Tomorrow, 7:00 pm" or "Sat 12 Dec, 7:00 pm". The day is
 * the London calendar day of the start, the same day its chip names. Null
 * when the value is not a London time.
 */
export function planStartLabel(startInput: string, now = new Date()): string | null {
  const parts = parseLondonInput(startInput);
  const today = londonToday(now);
  if (!parts || !today) return null;
  const days = Math.round((Date.UTC(parts.year, parts.month - 1, parts.day) - Date.UTC(today.year, today.month - 1, today.day)) / 86_400_000);
  const day = days === 0 ? todayWord(startInput, now) : days === 1 ? "Tomorrow" : dayWords(parts.year, parts.month, parts.day);
  return `${day}, ${clock(parts.hour, parts.minute)}`;
}

export function matchingEvent(draft: StoredPlanDraft | null | undefined, start: string, stops: readonly { venueId: string }[]) {
  if (!draft?.eventSchedule || draft.startTime !== start) return;
  return scheduleForStops(draft.eventSchedule, londonDateTimeInputToIso(start) ?? "", stops);
}

export function matchingEventEnd(draft: StoredPlanDraft | null | undefined, start: string, stops: readonly { venueId: string }[]) {
  const event = matchingEvent(draft, start, stops);
  if (!event) return;
  const end = lastStopFinish(event);
  return end === null ? null : new Date(end).toISOString();
}

export function planEndLabel(startInput: string, stopCount: number, walkMinutes: number | null, eventEnd?: string | null): string | null {
  const parts = parseLondonInput(startInput);
  if (!parts || stopCount < 1) return null;
  if (eventEnd === null) return "Finish not listed";
  if (eventEnd !== undefined) {
    const finish = londonToday(new Date(eventEnd));
    if (!finish) return null;
    const day = finish.year !== parts.year || finish.month !== parts.month || finish.day !== parts.day
      ? ", " + dayWords(finish.year, finish.month, finish.day) : "";
    return "About " + clock(finish.hour, finish.minute) + day;
  }
  const end = parts.hour * 60 + parts.minute + stopCount * MINUTES_AT_EACH_PUB + (walkMinutes ?? 0);
  const rounded = Math.ceil(end / 5) * 5;
  const time = clock(Math.floor(rounded / 60) % 24, rounded % 60);
  const days = Math.floor(rounded / (24 * 60));
  if (!days) return `About ${time}`;
  const finish = calendarDay(parts, days);
  return `About ${time}, ${dayWords(finish.getUTCFullYear(), finish.getUTCMonth() + 1, finish.getUTCDate())}`;
}

function calendarDay(today: NonNullable<ReturnType<typeof londonToday>>, offset: number): Date {
  return new Date(Date.UTC(today.year, today.month - 1, today.day + offset));
}

function startsPlan(prefix: string): boolean {
  const lead = prefix.toLowerCase().trim().replace(/(?:,|\b(?:at|from|for))$/, "").trim();
  if (!lead || /\b(?:start(?:s|ing)?|begin(?:s|ning)?|meet(?:ing)?|first pint)$/.test(lead)) return true;
  const clause = lead.split(/[,;.!?]/).at(-1)!;
  if (/\b(?:end(?:s|ing)?|finish(?:es|ing)?|wrap(?:s|ping)? up|leav(?:e|es|ing)|last|clos(?:e|es|ing)|home|depart(?:s|ure|ing)?)\b/.test(clause)) return false;
  if (/\b(?:pubs?|bars?|drinks?|pints?|crawl|night out|near me)$/.test(lead)) return true;
  const place = lead.split(/\s+(?:in|around|near)\s+/).at(-1);
  return NIGHT_AREAS.some((area) => [area.name, ...area.aliases].some((name) => name.toLowerCase() === place));
}

/** Only use a single start tied directly to the day. A range or an end is not a start. */
export function palPlanStartInput(query: string, now = new Date()): string | null {
  const days = [...query.matchAll(/\b(today|tonight|tomorrow)\b/gi)];
  const times = [...query.matchAll(/\b(\d{1,2})(?:([:.])(\d{2}))?(?:\s*([ap])\.?m)?\b\.?/gi)]
    .filter((match) => match[2] === ":" || match[4]);
  if (days.length !== 1 || times.length !== 1) return null;
  const day = days[0]!;
  const time = times[0]!;
  const [first, last] = day.index < time.index ? [day, time] : [time, day];
  const between = query.slice(first.index + first[0].length, last.index).trim();
  if (!/^(?:(?:night|evening)\b)?,?\s*(?:start(?:ing)?\s*)?(?:at|from)?$/i.test(between)) return null;
  const before = query.slice(0, first.index);
  const after = query.slice(last.index + last[0].length);
  if (!startsPlan(before)) return null;
  if (/^\s*(?:finish|end|closes?|closing|last orders|curfew|train|bus|tube|departure)\b/i.test(after)) return null;
  if (/\d\s*(?:-|–|to|and|or)\s*$/i.test(before) || /^\s*(?:-|–|to|or)\s*\d/i.test(after)) return null;

  let hour = Number(time[1]);
  const minute = Number(time[3] ?? 0);
  const period = time[4]?.toLowerCase();
  if (period) {
    if (hour < 1 || hour > 12) return null;
    hour = hour % 12 + (period === "p" ? 12 : 0);
  } else {
    if (hour <= 12 && !/^0\d$/.test(time[1]!)) return null;
    if (/^\s*(?:in the )?(?:morning|afternoon|evening|night)\b/i.test(after)) return null;
  }
  if (hour > 23 || minute > 59 || (hour < 12 && /^(?:night|evening)\b/i.test(between))) return null;
  const today = londonToday(now);
  if (!today) return null;
  const date = calendarDay(today, day[0].toLowerCase() === "tomorrow" ? 1 : 0);
  const value = date.toISOString().slice(0, 10) + "T" + String(hour).padStart(2, "0") + ":" + String(minute).padStart(2, "0");
  return londonNightsAhead(value, now)?.past === false ? value : null;
}

/** Today and the three days after it, each keeping the chosen clock time. */
export function planDayChoices(startInput: string, now = new Date()): PlanWhenChoice[] {
  const today = londonToday(now);
  if (!today) return [];
  const time = startInput.slice(11) || "19:00";
  return Array.from({ length: DAY_CHOICES }, (_, offset) => {
    const date = calendarDay(today, offset);
    const value = `${date.toISOString().slice(0, 10)}T${time}`;
    return {
      value,
      label: offset === 0 ? todayWord(value, now) : offset === 1 ? "Tomorrow"
        : dayWords(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()),
      chosen: value.slice(0, 10) === startInput.slice(0, 10),
      past: false,
    };
  });
}

/**
 * The day choices beside a late start that is still tonight. Tonight's own
 * day goes, because the late start is that choice. A small-hours start is not
 * a time to carry to another day, so those days start at 19:00.
 */
export function planDayChoicesAfterTonight(startInput: string, now = new Date()): PlanWhenChoice[] {
  const early = (parseLondonInput(startInput)?.hour ?? 0) < LONDON_NIGHT_ENDS_HOUR;
  return planDayChoices(early ? `${startInput.slice(0, 10)}T19:00` : startInput, now)
    .filter(({ value }) => londonNightsAhead(value, now)?.nights !== 0)
    .map((choice) => ({ ...choice, chosen: choice.chosen && !early }));
}

/** Four evening hours on the chosen day. An hour that has gone is marked past. */
export function planTimeChoices(startInput: string, now = new Date()): PlanWhenChoice[] {
  const date = startInput.slice(0, 10);
  if (!parseLondonInput(`${date}T00:00`)) return [];
  return TIME_CHOICES.map((time) => {
    const value = `${date}T${time}`;
    const [hour = 0, minute = 0] = time.split(":").map(Number);
    return { value, label: clock(hour, minute), chosen: value === startInput, past: londonNightsAhead(value, now)?.past ?? true };
  });
}
