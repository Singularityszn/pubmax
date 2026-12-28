// Concierge What's-On intents (Task W5 / B7). Pure detection + grounding for
// natural-language "what's on" questions ("quiz tonight near me", "what's on in
// Soho", "where's showing the football", "curry club deals"). The concierge is
// GROUNDED: it answers only from real What's-On store rows (each carrying
// {source, observedAt}) and refuses honestly — "no verified listings for X" —
// when nothing matches. It never invents a listing.
//
// This module holds ONLY pure logic (detection, area/day filtering, DTO
// shaping). The route feeds it rows loaded from lib/whatsOnStore so this stays
// cheap and testable with no server imports.

import { semanticAskRequest } from "@/lib/ask/requestPolicy";
import { hasSportsIntent } from "@/lib/concierge/sportsIntent";
import { isBeforeNightServiceEnd } from "@/lib/nightServiceDay";
import { NIGHT_SERVICE_END_HOUR } from "@/lib/nightServiceHours";
import { londonWallTimeToUtcMs } from "@/lib/londonWallTime";
import { outDayWindow } from "@/lib/out/dayWindow";
import { londonDayKey } from "@/lib/londonHour";
import {
  WHATS_ON_KINDS,
  filterTonight,
  whatsOnBarePriceGbp,
  type WhatsOnKind,
  type WhatsOnRow,
} from "@/lib/whatsOn";

// A parsed What's-On concierge request. `window` is time-awareness: "tonight"
// clamps to this evening's London window; every other window names London days
// (see askedDays); undefined means "any upcoming listing of this kind".
type WhatsOnWindow = "tonight" | "today" | "tomorrow" | "weekend" | "next weekend" | "weekday";

export type WhatsOnQuery = {
  kind?: WhatsOnKind;
  window?: WhatsOnWindow;
  weekday?: number; // 0=Sun..6=Sat, only when window === "weekday"
  area?: string;
};

// Per-kind natural-language triggers. Order matters only for the human label;
// detection ORs across all of them. Kept deliberately tight — a false positive
// steals a query from the venue-ranking concierge.
const KIND_TERMS: Record<Exclude<WhatsOnKind, "sport">, RegExp> = {
  quiz: /\b(?:quiz|quizzes|trivia|pub quiz)\b/i,
  deal: /\b(?:deal|deals|offer|offers|curry club|steak club|burger club|wing(?:s)? night|happy hour|2 for 1|two for one)\b/i,
  music: /\b(?:live music|gig|gigs|band|bands|dj set|karaoke|open mic|jam night)\b/i,
  event: /\b(?:comedy|stand-?up|theatre|theater|club night|playhouse)\b/i,
};

// A generic "what's on" phrasing carries a What's-On intent even without a kind.
const WHATS_ON_PHRASE = /\b(?:what'?s on|whats on|anything on|on tonight|things to do|what is on)\b/i;

// Words that follow "near"/"in"/"around" but are NOT areas.
const NON_AREA =
  /^(?:me|here|us|mine|my area|there|now|tonight|today|the\s+\S+|a\s+\S+|an\s+\S+)$/i;

function detectKind(text: string): WhatsOnKind | undefined {
  return WHATS_ON_KINDS.find((kind) => kind === "sport"
    ? hasSportsIntent(text) : KIND_TERMS[kind].test(text));
}

const WEEKDAYS: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

export function detectOfferArea(text: string): string | undefined {
  const match = text.match(
    /\b(?:near|around|in|at)\s+([\p{L}][\p{L}' .-]*?)(?=\s+(?:tonight|today|tomorrow|this|next|over|for|on|at|under|with|right now|now|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b|\s*,|[.!?;]|$)/iu,
  );
  const area = match?.[1]?.trim().replace(/\s+/g, " ");
  if (!area || NON_AREA.test(area)) return undefined;
  return area;
}

/**
 * Detect a What's-On intent in free text. Returns null when the query carries no
 * What's-On signal (so the route falls back to venue ranking). A query counts as
 * What's-On when it names a kind (quiz/sport/deal/music) or uses a "what's on"
 * phrasing.
 */
export function detectWhatsOnIntent(text: string): WhatsOnQuery | null {
  text = semanticAskRequest(text, false);
  const kind = detectKind(text);
  const hasPhrase = WHATS_ON_PHRASE.test(text);
  if (!kind && !hasPhrase) return null;

  const query: WhatsOnQuery = {};
  if (kind) query.kind = kind;

  if (/\b(?:tonight|this evening|on tonight|right now|later tonight)\b/i.test(text)) {
    query.window = "tonight";
  } else if (/\btomorrow\b/i.test(text)) {
    query.window = "tomorrow";
  } else {
    const dayMatch = text.match(
      /\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i,
    );
    const weekday = WEEKDAYS[dayMatch?.[1]?.toLowerCase() ?? ""];
    if (weekday !== undefined) {
      query.window = "weekday";
      query.weekday = weekday;
    } else if (/\bnext weekend\b/i.test(text)) {
      query.window = "next weekend";
    } else if (/\bweekend\b/i.test(text)) {
      query.window = "weekend";
    } else if (/\btoday\b/i.test(text)) {
      query.window = "today";
    }
  }

  const area = detectOfferArea(text);
  if (area) query.area = area;

  return query;
}

function normalise(value: string): string {
  return value.trim().toLocaleLowerCase("en-GB").replace(/\s+/g, " ");
}

/**
 * Filter rows to those whose place text mentions the requested area. Rows carry
 * a placeName (often "Venue, Neighbourhood") and an optional detail (often a
 * postcode/area) — both are matched so "in Chelsea" finds "Sporting Page,
 * Chelsea". This is a factual string match, never a fuzzy relocation.
 */
export function filterRowsByArea(rows: WhatsOnRow[], area: string): WhatsOnRow[] {
  const needle = normalise(area);
  if (!needle) return rows;
  return rows.filter((row) => {
    const hay = normalise(`${row.placeName} ${row.detail ?? ""}`);
    return hay.includes(needle);
  });
}

function dayAfter(day: string, days: number): string {
  return new Date(Date.parse(`${day}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * The London days a question names. Before 04:00 the night before is still
 * running, so "tomorrow" and "weekend" count from that night, as /out does.
 */
export function askedDays(query: WhatsOnQuery, now: number): string[] {
  const today = londonDayKey(now);
  if (query.window === "tomorrow") return [londonDayKey(outDayWindow("tomorrow", now).startMs)];
  if (query.window === "weekday" && query.weekday !== undefined) {
    return [dayAfter(today, (query.weekday - weekdayOf(today) + 7) % 7)];
  }
  if (query.window === "weekend" || query.window === "next weekend") {
    const first = londonDayKey(outDayWindow("weekend", now).startMs);
    const friday = query.window === "weekend" ? first : dayAfter(first, 7);
    return [friday, dayAfter(friday, 1), dayAfter(friday, 2)];
  }
  return [today];
}

function weekdayOf(day: string): number {
  return new Date(`${day}T12:00:00Z`).getUTCDay();
}

function londonBoundary(day: string, hour: number): number {
  const date = new Date(day);
  return londonWallTimeToUtcMs(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), hour);
}

/**
 * The listings a question asked for: its area and its day. Every caller of
 * detectWhatsOnIntent narrows rows here. A row that states no day cannot
 * answer a question that names one.
 */
export function rowsForWhatsOnQuery(rows: WhatsOnRow[], query: WhatsOnQuery, now: number): WhatsOnRow[] {
  const inArea = query.area ? filterRowsByArea(rows, query.area) : rows;
  if (!query.window) return inArea;
  if (query.window === "tonight") return filterTonight(inArea, now);
  const days = askedDays(query, now);
  // Include daytime listings as well as the evening. After midnight an event
  // still belongs to the previous night, but its card shows the actual date.
  const hour = query.window === "today" || query.window === "weekday" ? 0 : NIGHT_SERVICE_END_HOUR;
  const from = londonBoundary(days[0]!, hour);
  const until = londonBoundary(dayAfter(days[days.length - 1]!, 1), hour);
  return inArea.filter((row) => {
    if (!row.startsAt) return !!row.startsDate && days.includes(row.startsDate);
    const start = Date.parse(row.startsAt);
    return start >= from && start < until;
  });
}

const listingDate = new Intl.DateTimeFormat("en-GB", {
  weekday: "short", day: "numeric", month: "short", timeZone: "Europe/London",
});

/** "Fri 9 Oct", so a reader can see which day a listing is for. */
export function whatsOnListingDayLabel(row: Pick<WhatsOnRow, "startsAt" | "startsDate">): string | null {
  const start = Date.parse(row.startsAt ?? row.startsDate ?? "");
  return Number.isFinite(start) ? listingDate.format(start).replace(",", "") : null;
}

// Grounded, provenance-carrying listing DTO returned to the client. Mirrors the
// row's honest fields; never adds anything the row did not attest.
type WhatsOnListingDto = {
  id: string;
  kind: WhatsOnKind;
  title: string;
  venue: string;
  venueId?: string;
  startsAt?: string;
  startsDate?: string;
  endsAt?: string;
  timeEvidence?: string;
  detail?: string;
  priceGbp?: number;
  confidence: WhatsOnRow["confidence"];
  source: { label: string; url: string };
};

export type WhatsOnAnswer = {
  mode: "whats-on";
  kind: WhatsOnKind | null;
  window: WhatsOnWindow | null;
  area: string | null;
  count: number;
  listings: WhatsOnListingDto[];
  message: string;
};

function toDto(row: WhatsOnRow): WhatsOnListingDto {
  const dto: WhatsOnListingDto = {
    id: row.id,
    kind: row.kind,
    title: row.title,
    venue: row.placeName,
    confidence: row.confidence,
    source: { label: row.source.label, url: row.source.url },
  };
  if (row.startsAt) dto.startsAt = row.startsAt;
  if (row.startsDate) dto.startsDate = row.startsDate;
  if (row.venueId) dto.venueId = row.venueId;
  if (row.endsAt) dto.endsAt = row.endsAt;
  if (row.timeEvidence) dto.timeEvidence = row.timeEvidence;
  if (row.detail) dto.detail = row.detail;
  const barePrice = whatsOnBarePriceGbp(row);
  if (barePrice !== null) dto.priceGbp = barePrice;
  return dto;
}

const WEEKDAY_LABELS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

function kindNoun(kind: WhatsOnKind | undefined, plural: boolean): string {
  const map: Record<WhatsOnKind, [string, string]> = {
    quiz: ["quiz night", "quiz nights"],
    sport: ["live-sport screening", "live-sport screenings"],
    deal: ["deal", "deals"],
    music: ["live-music night", "live-music nights"],
    event: ["listed night", "listed nights"],
  };
  if (!kind) return plural ? "listings" : "listing";
  return map[kind][plural ? 1 : 0];
}

export function whenPhrase(query: WhatsOnQuery, now: number): string {
  if (query.window === "tomorrow" && isBeforeNightServiceEnd(new Date(now))) {
    return " on " + listingDate.format(now).replace(",", "");
  }
  if (query.window === "weekday" && query.weekday !== undefined) {
    return ` on ${WEEKDAY_LABELS[query.weekday]}`;
  }
  if (query.window === "weekend") return " this weekend";
  return query.window ? ` ${query.window}` : "";
}

/**
 * Shape a grounded answer from already-filtered rows. When `rows` is empty the
 * message is an honest refusal that never invents a listing.
 */
export function buildWhatsOnAnswer(
  query: WhatsOnQuery,
  rows: WhatsOnRow[],
  now = Date.now(),
): WhatsOnAnswer {
  const listings = rows.slice(0, 6).map(toDto);
  const kind = query.kind ?? null;
  const area = query.area?.trim() || null;
  const where = area ? ` in ${area}` : "";
  const when = whenPhrase(query, now);

  let message: string;
  if (listings.length === 0) {
    // Honest refusal — no verified rows, so state that plainly and stop.
    message = `No sourced ${kindNoun(query.kind, true)}${where}${when} in the listings I can check.`;
  } else {
    const noun = kindNoun(query.kind, listings.length !== 1);
    message = `Found ${listings.length} sourced ${noun}${where}${when}.`;
  }

  return {
    mode: "whats-on",
    kind,
    window: query.window ?? null,
    area,
    count: listings.length,
    listings,
    message,
  };
}
