import { londonWallParts } from "@/lib/londonWallTime";
import { isBeforeNightServiceEnd } from "@/lib/nightServiceDay";
import { normaliseEventTitle, type WhatsOnRow } from "@/lib/whatsOn";

const DATE_PARTS = { timeZone: "Europe/London", day: "numeric" } as const;
const LONG_DATE = new Intl.DateTimeFormat("en-GB", { ...DATE_PARTS, weekday: "long", month: "long" });
const SHORT_DATE = new Intl.DateTimeFormat("en-GB", { ...DATE_PARTS, weekday: "short", month: "short" });

/** Vibes calls an event "tonight" when it starts from 17:00 until the night service ends in London. */
const VIBES_EVENING_START_HOUR = 17;

/** Child and family genres come from the listing source's detail, never its title. */
export function isVibesListingForTonight(row: WhatsOnRow): boolean {
  if (row.kind === "event" && /\b(child(?:ren)?|family|families|kids?)\b/i.test(row.detail ?? "")) return false;
  if (!row.startsAt || row.kind === "deal") return true;
  const { hour } = londonWallParts(new Date(row.startsAt));
  return hour >= VIBES_EVENING_START_HOUR || isBeforeNightServiceEnd(new Date(row.startsAt));
}

const plain = (text: string) => normaliseEventTitle(text).toLowerCase().replace(/^the\s+/, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * One row for each show, whichever sources list it and whatever kind they file
 * it under. The same show has one title, one start and one place. The row that
 * names a pub on our map wins, then the latest read.
 */
export function oneRowPerShow(rows: readonly WhatsOnRow[]): WhatsOnRow[] {
  const shown: WhatsOnRow[] = [];
  const shows = new Map<string, number[]>();
  for (const row of rows) {
    const start = row.startsAt ? Date.parse(row.startsAt) : row.startsDate;
    const key = start === undefined ? row.id : `${start}|${plain(row.title)}`;
    const held = shows.get(key) ?? [];
    const at = held.find((index) => samePlace(shown[index]!, row));
    if (at === undefined) {
      shows.set(key, [...held, shown.push(row) - 1]);
    } else if (rank(row, shown[at]!) > 0) shown[at] = row;
  }
  return shown;
}

function samePlace(a: WhatsOnRow, b: WhatsOnRow): boolean {
  return a.venueId && b.venueId ? a.venueId === b.venueId : plain(a.placeName) === plain(b.placeName);
}

function rank(next: WhatsOnRow, held: WhatsOnRow): number {
  return Number(Boolean(next.venueId)) - Number(Boolean(held.venueId)) || Date.parse(next.observedAt) - Date.parse(held.observedAt);
}

/** Pub quiz, music and sport rows lead, then other pub listings, then general events. */
export function vibesListingPriority(row: WhatsOnRow): number {
  if (row.venueId && (row.kind === "quiz" || row.kind === "music" || row.kind === "sport")) return 0;
  return row.venueId ? 1 : 2;
}

/** "Pub quiz — Tuesdays 7:30pm": the card prints the day and time itself. */
const WEEKLY_SLOT = /\s+[-\u2013\u2014]\s+(?:every\s+)?(?:mon|tues|wednes|thurs|fri|satur|sun)days?,?\s+(?:at\s+)?\d{1,2}(?:[:.]\d\d)?\s*(?:am|pm)?\s*$/i;

export function vibesListingDisplayTitle(title: string, occurrence: string | undefined): string {
  return normaliseEventTitle(withoutOccurrence(title, occurrence).replace(WEEKLY_SLOT, ""));
}

function withoutOccurrence(title: string, occurrence: string | undefined): string {
  if (!occurrence) return title;
  const date = new Date(occurrence.length === 10 ? `${occurrence}T12:00:00Z` : occurrence);
  if (!Number.isFinite(date.getTime())) return title;
  const long = LONG_DATE.formatToParts(date);
  const short = SHORT_DATE.formatToParts(date);
  const part = (parts: Intl.DateTimeFormatPart[], type: string) => parts.find((value) => value.type === type)?.value;
  const weekday = `(?:${part(long, "weekday")}|${part(short, "weekday")})\\.?`;
  const dayMonth = `${part(long, "day")}(?:st|nd|rd|th)?\\s+(?:${part(long, "month")}|${part(short, "month")})\\.?`;
  const prefix = new RegExp(`^\\s*(?:${weekday}(?:,?\\s+${dayMonth})?|${dayMonth})\\s*[:\\-\\u2013\\u2014]\\s*(?=\\S)`, "i");
  return title.replace(prefix, "");
}

export function listingPubInitial(name: string): string {
  return name.trim().replace(/^the\s+/i, "").charAt(0).toLocaleUpperCase("en-GB");
}
