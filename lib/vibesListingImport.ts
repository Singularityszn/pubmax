import { londonDateTimeInputToIso } from "@/lib/planIntake";
import type { PublicVibesDate } from "@/lib/publicVibesDates.server";
import { vibesListingHref } from "@/lib/vibesHref";
import { PRODUCTION_SITE_ORIGIN } from "@/lib/siteUrlConfig.mjs";

function calendarTime(line: string): number {
  const match = /^(?:DTSTART|DTEND|RECURRENCE-ID)(;TZID=Europe\/London)?:(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)(Z?)$/i.exec(line);
  if (!match) return NaN;
  const [, london, year, month, day, hour, minute, second, utc] = match;
  const local = `${year}-${month}-${day}T${hour}:${minute}`;
  if (london && !utc && second === "00") return Date.parse(londonDateTimeInputToIso(local) ?? "");
  if (!utc || london) return NaN;
  const iso = `${local}:${second}.000Z`;
  const ms = Date.parse(iso);
  return Number.isFinite(ms) && new Date(ms).toISOString() === iso ? ms : NaN;
}

// Pasted text stays on the device. Only a public link and the occurrence times take part in a match.
export function matchListingImport(text: string, dates: readonly PublicVibesDate[]) {
  const lines = text.trim().replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
  let url = lines[0];
  let occurrence = dates;
  let listingId: string | undefined;
  if (lines.length > 1) {
    const events = lines.filter(line => /^BEGIN:VEVENT$/i.test(line));
    if (events.length !== 1 || lines.some(line => /^(?:METHOD:CANCEL|STATUS:CANCELLED|CLASS:(?:PRIVATE|CONFIDENTIAL))$/i.test(line))) return [];
    const start = lines.indexOf(events[0]!);
    const end = lines.findIndex(line => /^END:VEVENT$/i.test(line));
    if (end <= start) return [];
    const event = lines.slice(start + 1, end);
    const links = event.filter(line => /^URL:/i.test(line));
    const times = event.filter(line => /^DTSTART[:;]/i.test(line));
    const ends = event.filter(line => /^DTEND[:;]/i.test(line));
    const ids = event.filter(line => /^RECURRENCE-ID[:;]/i.test(line));
    if (links.length > 1 || times.length !== 1 || ends.length > 1 || ids.length > 1) return [];
    const uid = event.find(line => /^UID:[a-zA-Z0-9_-]+@pubmaxxing\.com$/i.test(line));
    url = links[0]?.slice(4);
    if (!links.length) listingId = uid?.slice(4).split("@")[0];
    const at = calendarTime(times[0]!);
    if (ids[0] && calendarTime(ids[0]) !== at) return [];
    const finish = ends[0] && calendarTime(ends[0]);
    occurrence = dates.filter(date => Date.parse(date.startsAt) === at &&
      (finish === undefined || Date.parse(date.endsAt ?? "") === finish));
  }
  if (!url) return occurrence.filter(date => date.id === listingId);
  return occurrence.filter(date => date.url === url || date.sourceUrl === url ||
    PRODUCTION_SITE_ORIGIN + vibesListingHref({ listingId: date.id, startsAt: date.startsAt }) === url);
}
