import { londonWallParts } from "@/lib/londonWallTime";
import { isBeforeNightServiceEnd } from "@/lib/nightServiceDay";
import { listingHasStarted } from "@/lib/listingTiming";
import { normaliseEventTitle, type WhatsOnRow } from "@/lib/whatsOn";

const DATE_PARTS = { timeZone: "Europe/London", day: "numeric" } as const;
const LONG_DATE = new Intl.DateTimeFormat("en-GB", { ...DATE_PARTS, weekday: "long", month: "long" });
const SHORT_DATE = new Intl.DateTimeFormat("en-GB", { ...DATE_PARTS, weekday: "short", month: "short" });

/** Vibes calls an event "tonight" when it starts from 17:00 until the night service ends in London. */
const VIBES_EVENING_START_HOUR = 17;

/** Child and family genres come from the listing source's detail, never its title. */
export function isVibesListing(row: WhatsOnRow): boolean {
  return row.kind !== "event" || !/\b(child(?:ren)?|family|families|kids?)\b/i.test(row.detail ?? "");
}

/** Tonight also keeps a daytime event that is still on. */
export function isVibesListingForTonight(row: WhatsOnRow, now: number): boolean {
  if (!isVibesListing(row)) return false;
  if (!row.startsAt || row.kind === "deal" || (row.endsAt && listingHasStarted(row, now))) return true;
  const { hour } = londonWallParts(new Date(row.startsAt));
  return hour >= VIBES_EVENING_START_HOUR || isBeforeNightServiceEnd(new Date(row.startsAt));
}

/**
 * Two sources list one show when both name the same pub on our map and the same
 * start. Anything less certain stays as two rows: a pub can run two rooms, and
 * a quiz is not a gig. A match that a pub may show is not a show of its own.
 */
function isSameShow(a: WhatsOnRow, b: WhatsOnRow): boolean {
  return Boolean(a.venueId && a.startsAt && b.startsAt) && a.venueId === b.venueId &&
    Date.parse(a.startsAt!) === Date.parse(b.startsAt!) && a.source.label !== b.source.label &&
    (a.kind === b.kind || a.kind === "event" || b.kind === "event") &&
    a.confidence !== "derived" && b.confidence !== "derived";
}

/** The one show in the other source that this can be. Two at once are told apart by title. */
function onlyMatch(row: WhatsOnRow, other: WhatsOnRow, rows: readonly WhatsOnRow[]): boolean {
  let same = rows.filter((next) => next.source.label === other.source.label && isSameShow(row, next));
  if (same.length > 1) same = same.filter((next) => next.title.toLowerCase() === row.title.toLowerCase());
  return same.length === 1 && same[0] === other;
}

/** Run this inside the chosen filter, so a show stays under each kind its sources give it. */
export function oneRowPerShow<T extends { listing?: WhatsOnRow }>(picks: readonly T[]): T[] {
  const rows = picks.flatMap((pick) => pick.listing ?? []);
  return picks.filter(({ listing }) => !listing || !rows.slice(0, rows.indexOf(listing))
    .some((held) => onlyMatch(held, listing, rows) && onlyMatch(listing, held, rows)));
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
