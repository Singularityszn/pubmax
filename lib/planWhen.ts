// The London day and time used by the start field, Pal handoff and route labels.

import { NIGHT_AREAS } from "@/lib/nightAreas";
import { wantsPlanIdeas } from "@/lib/planIdeas";
import { NIGHT_SERVICE_END_HOUR, NIGHT_SERVICE_START_HOUR } from "@/lib/nightServiceHours";
import type { StoredPlanDraft } from "@/lib/planDraft";
import {
  LATE_DEFAULT_START_CUTOFF_MINUTES, LONDON_NIGHT_ENDS_HOUR, londonDateTimeInputFromIso,
  londonDateTimeInputToIso, londonNightsAhead, parseLondonInput, tonightLondonStartInput,
} from "@/lib/planIntake";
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

type LondonTime = NonNullable<ReturnType<typeof londonToday>>;

function startDay(start: LondonTime, today: LondonTime, days: number): string {
  if (days === 1) return "Tomorrow";
  if (days !== 0) return dayWords(start.year, start.month, start.day);
  if (start.hour >= NIGHT_SERVICE_END_HOUR && start.hour < NIGHT_SERVICE_START_HOUR) return "Today";
  return today.hour < NIGHT_SERVICE_END_HOUR && start.hour >= NIGHT_SERVICE_START_HOUR ? "This evening" : "Tonight";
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
  const days = (calendarDay(parts, 0).getTime() - calendarDay(today, 0).getTime()) / 86_400_000;
  return `${startDay(parts, today, days)}, ${clock(parts.hour, parts.minute)}`;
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

function calendarDay(today: LondonTime, offset: number): Date {
  return new Date(Date.UTC(today.year, today.month - 1, today.day + offset));
}

function startsPlan(prefix: string): boolean {
  const lead = prefix.toLowerCase().trim().replace(/(?:,|\b(?:at|from|for))$/, "").trim();
  if (!lead || /\b(?:start(?:s|ing)?|begin(?:s|ning)?|meet(?:ing)?|first pint)$/.test(lead)) return true;
  const clause = lead.split(/[,;.!?]/).at(-1)!;
  if (/\b(?:end(?:s|ing)?|finish(?:es|ing)?|wrap(?:s|ping)? up|leav(?:e|es|ing)|last|clos(?:e|es|ing)|home|depart(?:s|ure|ing)?)\b/.test(clause)) return false;
  if (/\b(?:pubs?|bars?|drinks?|pints?|crawl|night out|near me|surprise (?:me|us)|mystery night|night ideas)$/.test(lead)) return true;
  const place = lead.split(/\s+(?:in|around|near)\s+/).at(-1);
  if (place && /^(?:(?:east|west|north|south|central) )?london$/.test(place)) return true;
  return NIGHT_AREAS.some((area) => [area.name, ...area.aliases].some((name) => name.toLowerCase() === place));
}

/** A single weekday can suggest an editable evening for an idea. Never use an end time. */
export function palPlanStartInput(query: string, now = new Date()): string | null {
  const days = [...query.matchAll(/\b(today|tonight|tomorrow|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/gi)];
  const times = [...query.matchAll(/\b(\d{1,2})(?:([:.])(\d{2}))?(?:\s*([ap])\.?m)?\b\.?/gi)]
    .filter((match) => match[2] === ":" || match[4]);
  if (days.length !== 1 || times.length > 1) return null;
  const day = days[0]!;
  if (/\b(?:not|except|avoid|until|after|before|last|next)\s*$/i.test(query.slice(0, day.index))) return null;
  const weekday = WEEKDAYS.findIndex(label => day[0].toLowerCase().startsWith(label.toLowerCase()));
  const today = londonToday(now);
  if (!today || (weekday >= 0 && !wantsPlanIdeas(query))) return null;
  const offset = weekday < 0 ? Number(day[0].toLowerCase() === "tomorrow")
    : (weekday + 7 - calendarDay(today, 0).getUTCDay()) % 7;
  const date = calendarDay(today, offset);
  if (!times.length) {
    if (weekday < 0 || /\b(?:last|next|by|finish|until|end|before|after|morning|lunch|afternoon|at \d)\b/i.test(query)) return null;
    const suggestion = date.toISOString().slice(0, 10) + "T19:00";
    return londonNightsAhead(suggestion, now)?.past === false ? suggestion : null;
  }
  const time = times[0]!;
  const [first, last] = day.index < time.index ? [day, time] : [time, day];
  const between = query.slice(first.index + first[0].length, last.index).trim();
  if (!/^(?:(?:night|evening)\b)?,?\s*(?:start(?:ing)?\s*)?(?:at|from)?$/i.test(between)) return null;
  const before = query.slice(0, first.index);
  const after = query.slice(last.index + last[0].length);
  if (!startsPlan(before.replace(/\bon\s*$/i, ""))) return null;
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
  const value = date.toISOString().slice(0, 10) + "T" + String(hour).padStart(2, "0") + ":" + String(minute).padStart(2, "0");
  return londonNightsAhead(value, now)?.past === false ? value : null;
}

/** Refresh an open picker when the London day, label or suggested start changes. */
export function nextPlanDayChange(now: Date): number {
  const today = londonToday(now);
  if (!today) return Infinity;
  const date = calendarDay(today, 0).toISOString().slice(0, 10);
  const midnight = calendarDay(today, 1).toISOString().slice(0, 10);
  const times = [NIGHT_SERVICE_END_HOUR * 60, LONDON_NIGHT_ENDS_HOUR * 60, LATE_DEFAULT_START_CUTOFF_MINUTES];
  // When London clocks go back, the second 01:00 can reopen late starts.
  if (today.hour === 1) times.unshift(60);
  const changes = times.map(minutes => {
    const hour = String(Math.floor(minutes / 60)).padStart(2, "0");
    return `${date}T${hour}:${String(minutes % 60).padStart(2, "0")}`;
  });
  changes.push(`${midnight}T00:00`);
  const next = changes.map(value => londonDateTimeInputToIso(value, now)).find(Boolean);
  if (!tonightLondonStartInput(now)) return next ? Date.parse(next) : Infinity;
  // The next quarter at least 15 minutes away advances one minute after each quarter.
  const minute = Math.floor(now.getTime() / 60_000);
  const advance = (minute + 15 - ((minute - 1) % 15)) * 60_000;
  return Math.min(advance, next ? Date.parse(next) : Infinity);
}

/** A late shortcut replaces today's evening only before London midnight. */
export function planDayChoices(startInput: string, now = new Date(), tonight: string | null = null): PlanWhenChoice[] {
  const today = londonToday(now);
  if (!today) return [];
  const start = parseLondonInput(startInput);
  const early = start && start.hour < NIGHT_SERVICE_END_HOUR;
  const choices: PlanWhenChoice[] = [];
  for (let offset = 0; offset < DAY_CHOICES; offset++) {
    if (tonight && offset === 0 && today.hour >= NIGHT_SERVICE_END_HOUR) continue;
    const date = calendarDay(today, offset).toISOString().slice(0, 10);
    // A late shortcut can cross midnight. Reserve its calendar date for the
    // coming evening, and carry custom early times to the other dates.
    const useEvening = tonight && early && (date === tonight.slice(0, 10) || startInput === tonight);
    const time = !start || useEvening ? "19:00" : startInput.slice(11);
    const value = `${date}T${time}`;
    const parts = parseLondonInput(value);
    if (!parts) continue;
    choices.push({ value, label: startDay(parts, today, offset), chosen: value === startInput && value !== tonight, past: false });
  }
  return choices;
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
