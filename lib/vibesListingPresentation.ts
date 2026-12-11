import { londonWallParts } from "@/lib/londonWallTime";
import type { WhatsOnRow } from "@/lib/whatsOn";

const DATE_PARTS = { timeZone: "Europe/London", day: "numeric" } as const;
const LONG_DATE = new Intl.DateTimeFormat("en-GB", { ...DATE_PARTS, weekday: "long", month: "long" });
const SHORT_DATE = new Intl.DateTimeFormat("en-GB", { ...DATE_PARTS, weekday: "short", month: "short" });

/** Vibes calls an event "tonight" only when its stated start is 17:00 or later in London. */
const VIBES_EVENING_START_HOUR = 17;

/** Child and family genres come from the listing source's detail, never its title. */
export function isVibesListingForTonight(row: WhatsOnRow): boolean {
  if (row.kind === "event" && /\b(child(?:ren)?|family|families|kids?)\b/i.test(row.detail ?? "")) return false;
  if (!row.startsAt || row.kind === "deal") return true;
  return londonWallParts(new Date(row.startsAt)).hour >= VIBES_EVENING_START_HOUR;
}

/** Pub quiz, music and sport rows lead, then other pub listings, then general events. */
export function vibesListingPriority(row: WhatsOnRow): number {
  if (row.venueId && (row.kind === "quiz" || row.kind === "music" || row.kind === "sport")) return 0;
  return row.venueId ? 1 : 2;
}

export function vibesListingDisplayTitle(title: string, occurrence: string | undefined): string {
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
