// The London day and time used by the start field, Pal handoff and route labels.

import { NIGHT_SERVICE_END_HOUR, NIGHT_SERVICE_START_HOUR } from "@/lib/nightServiceHours";
import type { StoredPlanDraft } from "@/lib/planDraft";
import {
  defaultLondonStartInput, LATE_DEFAULT_START_CUTOFF_MINUTES, LONDON_NIGHT_ENDS_HOUR, londonDateTimeInputFromIso,
  londonDateTimeInputToIso, londonNightsAhead, parseLondonInput, tonightLondonStartInput,
} from "@/lib/planIntake";
import { MINUTES_AT_EACH_PUB, scheduleForStops, lastStopFinish } from "@/lib/planEventSchedule";

/** The London start that the map hands to /plan. */
export const PLAN_START_PARAM = "start";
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

/** False when the words before a time are about an end, such as "wrap up tomorrow at 10pm". */
function startsPlan(prefix: string): boolean {
  const lead = prefix.toLowerCase().trim().replace(/(?:,|\b(?:at|from|for|on))$/, "").trim();
  if (/\b(?:start(?:s|ing)?|begin(?:s|ning)?|meet(?:ing)?|first pint)$/.test(lead)) return true;
  return !/\b(?:end(?:s|ing)?|finish(?:es|ing)?|wrap(?:s|ping)? up|leav(?:e|es|ing)|last|clos(?:e|es|ing)|home|depart(?:s|ure|ing)?|trains?|bus|flight)\b/.test(lead.split(/[,;.!?]/).at(-1)!);
}

/** The only shapes that name a day. Bare "sat", "sun" and "mon" are other words unless a night or a time follows. */
const DAY_WORDS = /\b(?:day after tomorrow|tomorrow|today|tonight|this (?:evening|afternoon)|(?:this|next)\s+(?:mon|tues?|weds?|thurs?|fri|sat|sun)|(?:(?:this|next)\s+)?(?:weekend|(?:mon|tues|wednes|thurs|fri|satur|sun)day)|(?:fri|weds?|thurs?|tues?)|(?:mon|sat|sun)(?=\s+(?:night|evening|afternoon|lunch|at \d|\d{1,2}(?:[:.]\d\d)?\s*[ap]m)))\b/gi;

const NUMBER = "(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)";
/** "at 7 on Saturday" is an evening out. An hour such as "at 1" could be either. */
const EVENING_HOUR = new RegExp(`\\bat ([5-9])\\s+(?:on\\s+)?(?=${DAY_WORDS.source})`, "gi");

/** Numbers that are plainly people, pubs, money, distance or a postcode. */
const PLAIN_NUMBERS = new RegExp(`£\\d+(?:\\.\\d+)?|\\b(?:under|below|budget|max) \\d+\\b|\\b${NUMBER}(?:\\s*(?:-|–|to|or)\\s*${NUMBER})?\\s*(?:people|friends|mates|of us|pubs?|bars?|stops?|pints?|drinks?|quid|pounds|min(?:ute)?s?|km|miles?)\\b|\\b(?:table )?for ${NUMBER}\\b(?!\\s*(?:[ap]\\.?m\\b|o'?clock|[-–:./]|to \\d))|\\b(?:n|e|w|s|se|sw|nw|ec|wc)\\d{1,2}[a-z]?\\b|\\b(?:my \\d+(?:st|nd|rd|th)|\\d+(?:st|nd|rd|th) birthday|zone \\d|seven (?:dials|sisters))\\b`, "gi");
/** Wishes that sound like doubt: "Friday but cheap", "not too late". */
const WISHES = /\b(?:but )?not too \w+|\bbut cheap\b|\bcheap one\b/gi;
/**
 * Every reason to leave the start alone. `anywhere` holds dates, feast days and times that we do not read.
 * `beside` is for the clause that holds the day, where "#" stands for the day.
 */
const DOUBT = {
  anywhere: new RegExp(`\\d|\\b(?:jan(?:uary)?|feb(?:ruary)?|april?|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|weeks?|fortnight|months?|years?|midnight|morning|breakfast|o'?clock|easter|christmas|xmas|boxing|hogmanay|halloween|bank holiday|eve|yesterday|this one|valentine\\w*|(?:st|saint) patrick\\w*|carnival|remembrance)\\b|#\\W*\\b(?:no|nope|nah)\\b|\\b(?:at|from|by|until|till|around) (?:half|quarter|${NUMBER})\\b`, "i"),
  beside: new RegExp([
    // Turned down, moved, already gone, or only perhaps.
    "\\b(?:not?|never|cannot|(?:ca|do|wo|did|does|is|are|could|should|would)n['’]?t|none|nothing|nobody|unable|cancel\\w*|mov(?:e|ed|ing)|avoid\\w*|skip\\w*|busy|but|except|unless|instead|rather|if|when|was|were|went|forget|without|exclud\\w*|rul\\w* out|other than|previous|gone)\\b",
    // Another day, counted from this one.
    `\\b(?:after|before|since|past|half|quarter|${NUMBER}|an hour|days?|(?:in|of) (?:may|march|spring|summer|autumn|winter))\\b`,
    "\\b(?:last|next|any|every|each|most|other|another|following|first|second|third|fourth|from|by|until|till) (?:the )?#",
    "#(?:['’]| (?:the|is|onwards?|someday|sometime|soon|following|next)\\b)",
    // A feast day.
    "\\b(?:good|pancake|shrove|ash|black|cyber|maundy|palm|whit|bowl|mother\\w*|father\\w*) #",
    "\\bsheffield #",
    // A range.
    "(?:#|\\b(?:mon|sat|sun))\\s*(?:[-–/&+]|or|and|to)\\s*(?:#|(?:mon|sat|sun)\\b)",
  ].join("|"), "i"),
};

const dayMatches = (query: string) => [...query.matchAll(DAY_WORDS)];

/** A day is read unless there is doubt. People, pubs, money and places beside it are not doubt. */
function inDoubt(query: string, exact: boolean): boolean {
  const rest = (exact ? query.replace(/(?:\b(?:at|from)\s+)?\b\d{1,2}(?:[:.]\d\d(?:\s*[ap]\.?m\b\.?)?|\s*[ap]\.?m\b\.?)/i, "") : query)
    .replace(WISHES, "").replace(PLAIN_NUMBERS, " pubs ").replace(/\bafter[ -]?work\b|\bhappy hour\b/gi, "").replace(DAY_WORDS, "#");
  return DOUBT.anywhere.test(rest) || rest.split(/[,;.!?\n]/).some((clause) => clause.includes("#") && DOUBT.beside.test(clause));
}

/** Days from `today`. A bare day is the nearest one, and "next" is the one in the next Monday to Sunday week. */
function daysAhead(words: string, today: LondonTime): number {
  const day = words.toLowerCase();
  if (day.startsWith("day after")) return 2;
  if (day === "tomorrow") return 1;
  const now = calendarDay(today, 0).getUTCDay();
  const weekend = day.endsWith("weekend");
  const wanted = WEEKDAYS.findIndex((name) => day.replace(/^(?:this|next)\s+/, "").startsWith(name.toLowerCase()));
  if (!weekend && wanted < 0) return 0;
  if (day.startsWith("next")) return ((8 - now) % 7 || 7) + (weekend ? 5 : (wanted + 6) % 7);
  return weekend ? now === 0 ? 0 : 6 - now : (wanted - now + 7) % 7;
}

const dateInput = (today: LondonTime, offset: number, time: string) => `${calendarDay(today, offset).toISOString().slice(0, 10)}T${time}`;
const ahead = (value: string, now: Date) => londonNightsAhead(value, now)?.past === false;

/** The hour when the words name no exact time. */
function usualStart(query: string): string {
  if (/\blate[ -]?night\b/i.test(query)) return "22:00";
  if (/\bafter[ -]?work\b/i.test(query)) return "17:30";
  return /\b(?:afternoon|lunch(?:time)?|brunch|daytime)\b/i.test(query) && !/\b(?:night|evening)\b/i.test(query) ? "14:00" : "19:00";
}

/**
 * The London start that a description asks for. Null when no day is named, or when the day or the time is not certain,
 * so the start on screen stands.
 */
export function planStartFromWords(words: string, now = new Date()): string | null {
  const query = words.replace(/\b(?:noon|midday)\b/gi, "12pm").replace(EVENING_HOUR, "at $1pm ");
  const today = londonToday(now);
  // "Sunday roast tonight" is about tonight.
  const named = dayMatches(query);
  const days = named.filter((match) => !/^\s+roast/i.test(query.slice(match.index + match[0].length)));
  const day = (days[0] ?? named[0])?.[0].toLowerCase();
  if (!day || !today) return null;
  const exact = palPlanStartInput(query, now);
  if (inDoubt(query, Boolean(exact))) return null;
  const offset = daysAhead(day, today);
  if (days.some((match) => daysAhead(match[0], today) !== offset)) return null;
  if (exact) return exact;
  const time = usualStart(query);
  const usual = dateInput(today, offset, time);
  if (offset > 0) return usual;
  // After midnight, "tonight" is the night still going on, not the next evening.
  if (day === "tonight") return tonightLondonStartInput(now) ?? (time === "22:00" && ahead(usual, now) ? usual : defaultLondonStartInput(now));
  if (time !== "19:00") return ahead(usual, now) ? usual : null;
  const evening = [defaultLondonStartInput(now), tonightLondonStartInput(now)].find((value) => value?.startsWith(dateInput(today, 0, "")));
  if (evening) return evening;
  if (/^(?:today|this evening)$/.test(day)) return tonightLondonStartInput(now) ?? defaultLondonStartInput(now);
  // Late on Saturday, the weekend still has Sunday.
  return day.endsWith("weekend") && calendarDay(today, 0).getUTCDay() === 6 ? dateInput(today, 1, time) : null;
}

/** Only use a single start tied directly to the day. A range or an end is not a start. */
export function palPlanStartInput(query: string, now = new Date()): string | null {
  const days = dayMatches(query);
  const times = [...query.matchAll(/\b(\d{1,2})(?:([:.])(\d{2}))?(?:\s*([ap])\.?m)?\b\.?/gi)]
    .filter((match) => match[2] === ":" || match[4]);
  if (days.length !== 1 || times.length !== 1) return null;
  const day = days[0]!;
  const time = times[0]!;
  const [first, last] = day.index < time.index ? [day, time] : [time, day];
  const between = query.slice(first.index + first[0].length, last.index).trim();
  if (!/^(?:(?:night|evening|afternoon)\b)?,?\s*(?:start(?:ing)?\s*)?(?:at|from|on)?$/i.test(between)) return null;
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
  const at = `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
  const value = dateInput(today, daysAhead(day[0], today), at);
  return ahead(value, now) ? value : null;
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
