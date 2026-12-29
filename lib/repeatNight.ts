// "Same time next week?": a finished night, offered to its host again.
// Pure: which pub, which London time, and the words for both.

import { DEFAULT_CITY_ID, getCity } from "@/lib/cities";
import { cityIdFromVenueId, isNationalBaseVenueId, isNationalPubLinkId, venueCityPrefix } from "@/lib/cityVenueIds";
import { hostOnDatePlanBody } from "@/lib/openCrawl";
import type { PlanStopDTO } from "@/lib/plan";
import { londonDateTimeInputFromIso, londonDateTimeInputToIso, parseLondonInput } from "@/lib/planIntake";
import { planStartWords } from "@/lib/planPresentation";

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

export type RepeatPub = { venueId: string; name: string; area: string };

export function repeatNightPath(planId: string): string {
  return `/plan/${planId}?again=1`;
}

/** A possible stop ID. The server checks its current listing when the host saves. */
export function isPlannablePubId(venueId: string): boolean {
  if (isNationalBaseVenueId(venueId)) return isNationalPubLinkId(venueId);
  return /^venue-[a-z0-9-]{1,120}$/.test(venueId)
    && Boolean(cityIdFromVenueId(venueId) || !venueCityPrefix(venueId));
}

/** The one pub of the night, or null when the night had more than one. */
export function repeatNightPub(stops: readonly Pick<PlanStopDTO, "venueId" | "venueName">[]): RepeatPub | null {
  const [first, ...rest] = stops;
  if (!first || rest.some((stop) => stop.venueId !== first.venueId)) return null;
  const name = first.venueName.trim();
  return name && isPlannablePubId(first.venueId) ? { venueId: first.venueId, name, area: "" } : null;
}

/** "Islington, London", or the city alone when the index has no borough. */
export function repeatPubArea(venueId: string, borough: string | null | undefined): string {
  if (isNationalBaseVenueId(venueId)) return borough?.trim() ?? "";
  const city = getCity(cityIdFromVenueId(venueId) ?? DEFAULT_CITY_ID).displayName;
  const area = borough?.trim();
  return area && area !== city ? `${area}, ${city}` : city;
}

/**
 * Seven London calendar days on, at the same London clock time. The clock can
 * change in between, so this counts days and not hours. When that night has
 * gone too, it is the next week that has not.
 */
export function sameTimeNextWeek(startTime: string, now: number): string | null {
  const parts = parseLondonInput(londonDateTimeInputFromIso(startTime) ?? "");
  if (!parts) return null;
  const passed = Math.max(0, Math.floor((now - Date.parse(startTime)) / WEEK_MS));
  for (let weeks = Math.max(1, passed); weeks <= passed + 2; weeks += 1) {
    const day = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + weeks * 7)).toISOString().slice(0, 10);
    const at = (hour: number) => londonDateTimeInputToIso(
      `${day}T${String(hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`,
    );
    // The clocks skip an hour in March. A night in that hour starts an hour later.
    const iso = at(parts.hour) ?? at(parts.hour + 1);
    if (iso && Date.parse(iso) > now) return iso;
  }
  return null;
}

/** "Tuesday 12 January at 8pm". Minutes print only when there are some. */
export function nightWhen(startTime: string): string {
  const line = planStartWords(startTime)?.line;
  return line ? line.replace(/:00 (am|pm)$/, "$1").replace(/ (am|pm)$/, "$1") : "Time to be confirmed";
}

/** The leaf the calendar in the picture shows. */
export function nightCalendarDay(startTime: string): { month: string; day: string } {
  const parts = parseLondonInput(londonDateTimeInputFromIso(startTime) ?? "");
  if (!parts) return { month: "", day: "" };
  const month = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"][parts.month - 1]!;
  return { month, day: String(parts.day) };
}

/** "Sam, Priya and Finn", then "Sam, Priya, Finn and 2 more". */
export function lastTimeWith(names: readonly string[]): string {
  const shown = names.slice(0, 3);
  const more = names.length - shown.length;
  const words = more > 0 ? [...shown, `${more} more`] : shown;
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

export function repeatNightTitle(pubName: string): string {
  return `Pub night at ${pubName}`.slice(0, 80);
}

/**
 * The new private Plan: the stops and the time, and nothing else from last time. The old context names an
 * area, and a pub changed after sharing would leave the invite naming the wrong one.
 */
export function repeatNightPlanBody(input: {
  pub: RepeatPub; more?: RepeatPub[]; startIso: string; hostName: string;
}): Record<string, unknown> | null {
  const pubs = [input.pub, ...input.more ?? []];
  const body = hostOnDatePlanBody({
    title: repeatNightTitle(input.pub.name),
    creatorName: input.hostName,
    startIso: input.startIso,
    stops: pubs.map(({ venueId, name }) => ({ venueId, venueName: name })),
  });
  if (!Array.isArray(body?.stops) || body.stops.length !== pubs.length) return null;
  return {
    ...body,
    ...(!isNationalBaseVenueId(input.pub.venueId) ? { cityId: cityIdFromVenueId(input.pub.venueId) ?? DEFAULT_CITY_ID } : {}),
  };
}

export function repeatNightInviteText(pubName: string, startTime: string, line: string, address?: string | null): string {
  return [pubName, address, nightWhen(startTime), line.trim()].filter(Boolean).join("\n");
}
