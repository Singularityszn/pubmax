import { DAY_MS } from "@/lib/dayMs";
import { escapeIcsText, foldLine, formatIcsUtc } from "@/lib/icsExport";
import { listingOccurrenceKey, type ListingOccurrence } from "@/lib/listingRsvp";
import type { OpenNowState } from "@/lib/openNow";
import { londonDateTimeInputFromIso, londonDateTimeInputToIso } from "@/lib/planIntake";

type EventDetails = {
  id: string; host: string; title: string; meetingPoint: string;
  start: string; finish?: string | null;
  format: "coffee" | "walk" | "dinner" | "crawl" | "activity";
  visibility: "private" | "public";
  access?: string; cost?: string; stops?: readonly string[];
};

type Occurrence = EventDetails & { revision: number; cancelled: boolean; stops: readonly string[] };

export function hostDate(input: EventDetails): Occurrence | null {
  const start = londonDateTimeInputToIso(input.start);
  const finish = input.finish ? londonDateTimeInputToIso(input.finish) : null;
  if (!start || (input.finish && (!finish || finish <= start))) return null;
  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(input.id) || !input.host.trim() || !input.title.trim() || !input.meetingPoint.trim()) return null;
  return {
    id: input.id, host: input.host, title: input.title.trim(), format: input.format, visibility: input.visibility,
    meetingPoint: input.meetingPoint.trim(), access: input.access, cost: input.cost,
    stops: [...(input.stops ?? [])], start, finish, revision: 0, cancelled: false,
  };
}

type DateEdit = Partial<Omit<EventDetails, "id" | "host">> & { cancelled?: boolean };

export function editHostDate(date: Occurrence, edits: DateEdit): Occurrence | null {
  if (date.cancelled) return null;
  const next = hostDate({
    ...date, ...edits, id: date.id, host: date.host,
    start: edits.start ?? londonDateTimeInputFromIso(date.start)!,
    finish: edits.finish !== undefined ? edits.finish : date.finish && londonDateTimeInputFromIso(date.finish),
  });
  return next && { ...next, revision: date.revision + 1, cancelled: edits.cancelled === true };
}

// Advance the wall clock date first. Adding seven elapsed days moves a 19:00 meetup across a clock change.
function advanceWeek(instant: string, week: number): string {
  const wall = londonDateTimeInputFromIso(instant)!;
  return new Date(Date.parse(wall + ":00Z") + week * 7 * DAY_MS).toISOString().slice(0, 16);
}

export function weeklyDates(first: Occurrence, count: number): Occurrence[] {
  if (first.cancelled || !Number.isInteger(count) || count < 1 || count > 52) return [];
  const dates = [first];
  for (let week = 1; week < count; week++) {
    const start = advanceWeek(first.start, week);
    const next = hostDate({
      ...first, start, id: first.id + "-" + start.slice(0, 10),
      finish: first.finish && advanceWeek(first.finish, week),
    });
    if (!next) return [];
    dates.push(next);
  }
  return dates;
}

function published(history: readonly Occurrence[], host: string) {
  const latest = new Map<string, Occurrence>();
  for (const event of history) {
    if (event.host !== host) continue;
    if ((latest.get(event.id)?.revision ?? -1) <= event.revision) latest.set(event.id, event);
  }
  return [...latest.values()].filter((event) => event.visibility === "public")
    .sort((a, b) => a.start.localeCompare(b.start));
}

export function hostDates(history: readonly Occurrence[], host: string, now: Date) {
  const dates = published(history, host).filter((date) => !date.cancelled);
  const current = now.toISOString();
  return {
    upcoming: dates.filter((date) => date.start > current),
    ongoing: dates.filter((date) => date.start <= current && date.finish && date.finish > current),
    past: dates.filter((date) => (date.finish ?? date.start) <= current).reverse(),
  };
}

export function calendarExport(history: readonly Occurrence[], host: string, now: Date, subscribed: boolean) {
  if (!subscribed) return null;
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//PUBMAXXING//Host calendar//EN", "METHOD:PUBLISH"];
  for (const event of published(history, host)) {
    lines.push("BEGIN:VEVENT", "UID:" + event.id + "@pubmaxxing.com", "SEQUENCE:" + event.revision,
      "DTSTAMP:" + formatIcsUtc(now), "DTSTART:" + formatIcsUtc(new Date(event.start)));
    if (event.finish) lines.push("DTEND:" + formatIcsUtc(new Date(event.finish)));
    lines.push("SUMMARY:" + escapeIcsText(event.title), "LOCATION:" + escapeIcsText(event.meetingPoint),
      event.cancelled ? "STATUS:CANCELLED" : "STATUS:CONFIRMED", "END:VEVENT");
  }
  return [...lines, "END:VCALENDAR"].map(foldLine).join("\r\n") + "\r\n";
}

/** Only match an exact occurrence already approved by the listing reader. Never fetch an arbitrary URL. */
export function importOccurrence(choice: ListingOccurrence, approved: readonly (ListingOccurrence & { title: string })[], confirmed: boolean) {
  if (!confirmed || !choice.startsAt || !Number.isFinite(Date.parse(choice.startsAt))) return null;
  const key = listingOccurrenceKey(choice);
  const match = approved.find((event) => event.startsAt && listingOccurrenceKey(event) === key);
  return match ? { title: match.title, venueId: match.venueId, startTime: match.startsAt } : null;
}

export function aroundEvent(event: Occurrence, walkMinutes: number, open: (at: Date) => OpenNowState) {
  if (event.cancelled || !Number.isFinite(walkMinutes) || walkMinutes < 0) return { before: null, after: null };
  const walk = walkMinutes * 60_000;
  const leave = new Date(Date.parse(event.start) - walk);
  const arrive = event.finish ? new Date(Date.parse(event.finish) + walk) : null;
  return { before: open(leave) === true ? leave : null, after: arrive && open(arrive) === true ? arrive : null };
}
