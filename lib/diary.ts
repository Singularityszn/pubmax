// The Diary (Phase 1): a drinker's own dated log of pub visits.
//
// A diary entry is an OPINION about one visit, written for the person who
// made it: where, which London calendar day, an optional half-star rating and
// an optional short review. It is not a Visit Report (structured room facts
// with no stars, `lib/visitReports.ts`) and it is not a community vote
// (`lib/ratings.ts` aggregates those). Phase 1 entries are PRIVATE: only the
// owner reads them, and nothing here feeds a venue score, a feed or a count a
// stranger can see. "Tell your lot" (lib/tellYourLot.server.ts) is the one
// exception, and it is the owner's choice per log: the entry stays private
// and a separate friends-only Social post says only "@x was at <pub>".
//
// One entry per venue per London day per owner. A second log of the same pub
// on the same day is refused, so a diary reads as nights and never as taps.
//
// Duty of care: nothing here counts consumption. An entry records a visit and
// an opinion, never how much anybody drank.
//
// Pure leaf: no I/O, no Date.now(). Every time-sensitive function takes `now`.

import { londonDayKey } from "@/lib/pintContributions";
import { londonWeekOfDay } from "@/lib/londonWeek";
import { splitWithInput, type DiaryWithTag, type PintDropWithSummary } from "@/lib/pintDropWithTags";
import { parseRating, type RatingValue } from "@/lib/ratings";
import { cleanText } from "@/lib/textClean";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import type { VenueKind } from "@/lib/venues";

export function canLogDiaryVisit(kind: VenueKind | undefined) {
  return isPubVenueKind(kind) || kind === "restaurant";
}

export const MAX_DIARY_REVIEW = 280;
/** "Your usual here": one drink name, free text, private like the rest of the entry. */
export const MAX_DIARY_USUAL_DRINK = 40;
/**
 * "With": the free-text names of people who are not on PUBMAXX. A handle is
 * never kept here; structured tags enforce removal and blocks (lib/pintDropWithTags.ts).
 */
const MAX_DIARY_WITH_NAMES = 120;
const MAX_DIARY_VENUE_ID = 64;
const MAX_DIARY_VENUE_NAME = 120;

/**
 * The oldest day a diary may hold. A diary is a life log, so it reaches much
 * further back than a Visit Report's 90 days. The floor only catches a typed
 * year that cannot be a real night out.
 */
export const DIARY_EARLIEST_VISITED_ON = "2000-01-01";

/** Phase 1 has one visibility. Friends and public arrive with their policies. */
type DiaryVisibility = "private";

/** Validated fields the store persists (id and timestamps come from the store). */
export type DiaryEntryFields = {
  /**
   * The signing-in account's auth user id. The diary belongs to the account,
   * so it leaves with it. Never a handle and never a request field.
   */
  ownerUserId: string;
  venueId: string;
  venueName: string;
  /** The London calendar day of the visit (YYYY-MM-DD). */
  visitedOn: string;
  /** Half stars from 1 to 5, or null for a visit logged without a rating. */
  rating: RatingValue | null;
  review: string;
  /**
   * "Your usual here": the drink the owner orders at this pub, as they typed
   * it, at most MAX_DIARY_USUAL_DRINK characters. Empty when they left it. As
   * private as the review: nothing outside the owner's own reads sees it.
   */
  usualDrink?: string;
  /** "With": free-text names only, as private as the review. Empty when none. */
  withNames?: string;
  visibility: DiaryVisibility;
};

export type DiaryEntry = DiaryEntryFields & {
  id: string;
  createdAt: string;
  usualDrink: string;
  withNames: string;
};

export type DiaryEntryDTO = DiaryEntry & {
  privateVisit?: boolean;
  /**
   * The owner's own read of the entry's handle tags: approved handles and a
   * count of proposals. Absent when nobody is tagged or the read failed.
   */
  withTags?: PintDropWithSummary;
  /**
   * The same tags one row each, with the id the edit form takes one off by.
   * The owner's alone, like the rest of the entry. Absent when there are none.
   */
  withTagList?: DiaryWithTag[];
};

export type DiaryValidation =
  | { ok: true; value: DiaryEntryFields }
  | { ok: false; error: string };

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/** Today's London calendar day: the latest day a visit can be logged for. */
export function latestDiaryVisitedOn(now: Date = new Date()): string {
  return londonDayKey(now);
}

/**
 * Resolve an untrusted `visitedOn` to a London calendar day, or null when it is
 * unusable. Only a bare YYYY-MM-DD that names a real calendar day is accepted,
 * because the composer sends exactly that. Omitted means today in London. A
 * future day and a day before DIARY_EARLIEST_VISITED_ON are refused. This is
 * the server's window, so a hand-written POST meets the same bound as the date
 * input. Pure.
 */
function resolveDiaryVisitedOn(value: unknown, now: Date = new Date()): string | null {
  const today = latestDiaryVisitedOn(now);
  if (value === undefined || value === null || value === "") return today;
  return storedVisitDay(value, today);
}

function storedVisitDay(value: unknown, today: string): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!DATE_ONLY.test(trimmed)) return null;
  // Date.parse normalises impossible days such as 30 February, so the parsed
  // value must round-trip to the same text.
  const parsed = Date.parse(`${trimmed}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return null;
  if (new Date(parsed).toISOString().slice(0, 10) !== trimmed) return null;
  if (trimmed > today) return null;
  if (trimmed < DIARY_EARLIEST_VISITED_ON) return null;
  return trimmed;
}

type DiaryVisitStreak = { weeks: number; firstVisit: string; lastVisit: string };

export function longestDiaryVisitStreak(
  entries: readonly Pick<DiaryEntry, "visitedOn">[],
  today: string,
): DiaryVisitStreak | null {
  const days = new Set<string>();
  for (const entry of entries) {
    const day = storedVisitDay(entry.visitedOn, today);
    if (day) days.add(day);
  }

  let longest: DiaryVisitStreak | null = null;
  let previousWeek: number | undefined;
  let firstVisit = "";
  let weeks = 0;
  for (const day of [...days].sort()) {
    const week = londonWeekOfDay(day);
    if (week !== previousWeek) {
      if (previousWeek === undefined || week !== previousWeek + 1) {
        firstVisit = day;
        weeks = 0;
      }
      weeks++;
      previousWeek = week;
    }
    if (weeks >= 2 && weeks >= (longest?.weeks ?? 0)) {
      longest = { weeks, firstVisit, lastVisit: day };
    }
  }
  return longest;
}

/**
 * A review's length in characters, counted as code points: the one rule the
 * composer, the server and the database CHECK (`length(review)`) share, so an
 * emoji is one character everywhere and never two.
 */
export function diaryReviewLength(review: string): number {
  return [...review].length;
}

/** The first MAX_DIARY_REVIEW characters of what a person typed, cut on a code point. */
export function clampDiaryReviewInput(typed: string): string {
  const points = [...typed];
  return points.length > MAX_DIARY_REVIEW ? points.slice(0, MAX_DIARY_REVIEW).join("") : typed;
}

/** Control characters a review drops. Tab and newline are spacing the owner typed. */
const DIARY_REVIEW_CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F]/g;

/** Control characters and line breaks a usual drops: it is one line. */
const DIARY_USUAL_CONTROL = /[\u0000-\u001F\u007F-\u009F]/g;

/** Clean "your usual here": control characters out, inner spacing collapsed, ends trimmed. */
function cleanDiaryUsualDrink(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(DIARY_USUAL_CONTROL, " ").replace(/\s+/g, " ").trim();
}

/** The first MAX_DIARY_USUAL_DRINK characters of what a person typed, cut on a code point. */
export function clampDiaryUsualDrinkInput(typed: string): string {
  const points = [...typed];
  return points.length > MAX_DIARY_USUAL_DRINK
    ? points.slice(0, MAX_DIARY_USUAL_DRINK).join("")
    : typed;
}

/** A usual that is not text, or is too long, is refused rather than cut. */
function validateDiaryUsualDrink(
  value: unknown,
): { ok: true; value: string } | { ok: false; error: string } {
  if (value !== undefined && value !== null && typeof value !== "string") {
    return { ok: false, error: "Type your usual as a drink name." };
  }
  const usual = cleanDiaryUsualDrink(value);
  if ([...usual].length > MAX_DIARY_USUAL_DRINK) {
    return { ok: false, error: `Keep your usual to ${MAX_DIARY_USUAL_DRINK} characters.` };
  }
  return { ok: true, value: usual };
}

/**
 * The free-text names of a "With" field. Every `@token` is taken out, whether
 * or not it names an account, so removal and block checks control handle visibility.
 * Names past the cap are refused rather than cut.
 */
function validateDiaryWithNames(
  value: unknown,
): { ok: true; value: string } | { ok: false; error: string } {
  if (value !== undefined && value !== null && typeof value !== "string") {
    return { ok: false, error: "Type the names of who you were with." };
  }
  const names = splitWithInput(
    typeof value === "string" ? value.replace(DIARY_USUAL_CONTROL, " ") : "",
  ).names;
  if ([...names].length > MAX_DIARY_WITH_NAMES) {
    return { ok: false, error: `Keep the names to ${MAX_DIARY_WITH_NAMES} characters.` };
  }
  return { ok: true, value: names };
}

/**
 * Clean a review. It is the owner's own private words, so it is kept as typed:
 * control characters are stripped and the ends are trimmed, nothing else. No
 * copy filter runs on it, and angle brackets, newlines and inner spacing stay.
 * The length cap is a refusal in validateDiaryEntryCreate, never a cut.
 */
function cleanDiaryReview(value: unknown): string {
  if (typeof value !== "string") return "";
  return value.replace(DIARY_REVIEW_CONTROL, "").trim();
}

export function validateDiaryEntryCreate(
  input: {
    ownerUserId: string;
    venueId?: unknown;
    venueName?: unknown;
    visitedOn?: unknown;
    rating?: unknown;
    review?: unknown;
    usualDrink?: unknown;
    /** The raw "With" field. Its `@handles` are tags and never kept here. */
    withWho?: unknown;
    visibility?: unknown;
  },
  now: Date = new Date(),
): DiaryValidation {
  const ownerUserId = typeof input.ownerUserId === "string" ? input.ownerUserId.trim() : "";
  if (!ownerUserId) {
    return { ok: false, error: "Sign in to log a visit." };
  }

  const venueId = cleanText(input.venueId, MAX_DIARY_VENUE_ID);
  const venueName = cleanText(input.venueName, MAX_DIARY_VENUE_NAME);
  if (!venueId || !venueName) {
    return { ok: false, error: "Pick a pub from the map." };
  }

  const visitedOn = resolveDiaryVisitedOn(input.visitedOn, now);
  if (!visitedOn) {
    return { ok: false, error: "Pick the day you were there. It cannot be in the future." };
  }

  let rating: RatingValue | null = null;
  if (input.rating !== undefined && input.rating !== null && input.rating !== "") {
    rating = parseRating(input.rating);
    if (rating === null) {
      return { ok: false, error: "Pick a rating from 1 to 5 stars, in half stars." };
    }
  }

  const review = cleanDiaryReview(input.review);
  if (diaryReviewLength(review) > MAX_DIARY_REVIEW) {
    return { ok: false, error: `Keep the review to ${MAX_DIARY_REVIEW} characters.` };
  }

  const usualDrink = validateDiaryUsualDrink(input.usualDrink);
  if (!usualDrink.ok) return usualDrink;

  const withNames = validateDiaryWithNames(input.withWho);
  if (!withNames.ok) return withNames;

  if (
    input.visibility !== undefined
    && input.visibility !== null
    && input.visibility !== "private"
  ) {
    return { ok: false, error: "Diary entries are private for now." };
  }

  return {
    ok: true,
    value: {
      ownerUserId,
      venueId,
      venueName,
      visitedOn,
      rating,
      review,
      usualDrink: usualDrink.value,
      withNames: withNames.value,
      visibility: "private",
    },
  };
}

export type DiaryEntryPatch = {
  visitedOn?: string;
  rating?: RatingValue | null;
  review?: string;
  usualDrink?: string;
};

export type DiaryEditValidation =
  | { ok: true; value: DiaryEntryPatch }
  | { ok: false; error: string };

/**
 * Validate a correction to an existing entry. Only the things a person wrote
 * can change: the day, the stars, the words and their usual. The pub is the entry's
 * identity, so it never moves, and a body that names nothing to change is
 * refused rather than answered with a no-op. A key that is present is checked
 * with the same rules as logging it (`validateDiaryEntryCreate`), and a rating
 * of null clears the stars. Pure.
 */
export function validateDiaryEntryEdit(
  input: { visitedOn?: unknown; rating?: unknown; review?: unknown; usualDrink?: unknown },
  now: Date = new Date(),
): DiaryEditValidation {
  const patch: DiaryEntryPatch = {};

  if (input.visitedOn !== undefined) {
    const visitedOn =
      input.visitedOn === null || input.visitedOn === ""
        ? null
        : resolveDiaryVisitedOn(input.visitedOn, now);
    if (!visitedOn) {
      return { ok: false, error: "Pick the day you were there. It cannot be in the future." };
    }
    patch.visitedOn = visitedOn;
  }

  if (input.rating !== undefined) {
    if (input.rating === null || input.rating === "") {
      patch.rating = null;
    } else {
      const rating = parseRating(input.rating);
      if (rating === null) {
        return { ok: false, error: "Pick a rating from 1 to 5 stars, in half stars." };
      }
      patch.rating = rating;
    }
  }

  if (input.review !== undefined) {
    const review = cleanDiaryReview(input.review);
    if (diaryReviewLength(review) > MAX_DIARY_REVIEW) {
      return { ok: false, error: `Keep the review to ${MAX_DIARY_REVIEW} characters.` };
    }
    patch.review = review;
  }

  if (input.usualDrink !== undefined) {
    const usualDrink = validateDiaryUsualDrink(input.usualDrink);
    if (!usualDrink.ok) return usualDrink;
    patch.usualDrink = usualDrink.value;
  }

  if (Object.keys(patch).length === 0) {
    return { ok: false, error: "Change the day, the rating, the review or your usual." };
  }
  return { ok: true, value: patch };
}

/** Reverse chronological by visit day, newest log first within one day. */
export function compareDiaryEntries(a: DiaryEntry, b: DiaryEntry): number {
  if (a.visitedOn !== b.visitedOn) return a.visitedOn < b.visitedOn ? 1 : -1;
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? 1 : -1;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

let visitedOnFormatter: Intl.DateTimeFormat | null = null;

/** "Sun, 4 Oct 2026" for a London day key, read as the calendar day it names. */
export function diaryVisitedOnLabel(visitedOn: string): string {
  const parsed = Date.parse(`${visitedOn}T12:00:00Z`);
  if (!Number.isFinite(parsed)) return visitedOn;
  visitedOnFormatter ??= new Intl.DateTimeFormat("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  });
  return visitedOnFormatter.format(parsed);
}
