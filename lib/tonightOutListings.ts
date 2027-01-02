import { compareListingStartState, listingHasStarted } from "@/lib/listingTiming";
import type { OutResponse } from "@/lib/out/types";
import { canonicalOutVenueId, outRowHasPintBefore } from "@/lib/out/venueId";
import {
  OPEN_FOOTBALL_SOURCE_MAX_AGE_MS,
  dedupeRows,
  filterNotPast,
  isWeeklyProgramme,
  type WhatsOnRow,
} from "@/lib/whatsOn";

type TonightWhatsOnStatus = "idle" | "ready" | "empty" | "error";

export const TONIGHT_CACHED_LISTINGS_LINE = "May be out of date. Check with the pub.";

export type TonightOutAnswer = {
  body:
    | (Pick<OutResponse, "status" | "events" | "reason"> &
        Partial<
          Pick<
            OutResponse,
            "observedAt" | "listingsStatus" | "listingsReason" | "venueMatch" | "withdrawn"
          >
        >)
    | null;
  failed: boolean;
  pending: boolean;
};

const TONIGHT_READ_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Whether a row's own check is recent enough to be shown as on tonight.
 *
 * A weekly offer or music night keeps the longer limit in `isPastDated`.
 * OpenFootball fixtures use their 48-hour source expiry. Other rows require a
 * source check within the last day.
 */
export function isTonightCheckedRow(row: WhatsOnRow, now: number = Date.now()): boolean {
  if (isWeeklyProgramme(row)) return true;
  const observed = Date.parse(row.observedAt);
  if (!Number.isFinite(observed)) return false;
  const maxAge = row.kind === "sport" && row.id.startsWith("sport-fixture-of-")
    ? OPEN_FOOTBALL_SOURCE_MAX_AGE_MS
    : TONIGHT_READ_MAX_AGE_MS;
  return now - observed <= maxAge;
}

/** At a pub, or near a priced one, and checked recently. A card and its page share this. */
export function isPubListing(row: WhatsOnRow, now: number): boolean {
  return (canonicalOutVenueId(row.venueId) !== null || outRowHasPintBefore(row)) && isTonightCheckedRow(row, now);
}

/** Past-guarded, recently checked pub rows, or a theatre row with a pint before. */
export function filterTonightPubSurfaceRows(
  rows: readonly WhatsOnRow[],
  now: number = Date.now(),
): WhatsOnRow[] {
  // An unloaded map shard must not hide a venue that the listings service matched.
  return filterNotPast([...rows], now).filter(
    (row) => isPubListing(row, now) && (!listingHasStarted(row, now) || Boolean(row.endsAt)),
  ).sort((a, b) => compareListingStartState(a, b, now));
}

const PUBS_PER_FIXTURE = 3;

/**
 * One match is on at every pub that shows sport, so a match night would bury
 * everything else. Keep a few pubs for each match: the first ones when the rows
 * are already nearest first, otherwise an even spread.
 */
export function limitFixturePubs(rows: WhatsOnRow[], nearestFirst = false, limit = PUBS_PER_FIXTURE): WhatsOnRow[] {
  const fixtures = new Map<string, WhatsOnRow[]>();
  for (const row of rows) {
    if (!row.id.startsWith("sport-fixture-")) continue;
    const key = `${row.title}|${row.startsAt}`;
    const pubs = fixtures.get(key);
    if (pubs) pubs.push(row);
    else fixtures.set(key, [row]);
  }
  const kept = new Set([...fixtures.values()].flatMap((pubs, fixture) => {
    if (nearestFirst || pubs.length <= limit) return pubs.slice(0, limit);
    return Array.from({ length: limit }, (_, slot) =>
      pubs[(Math.floor((slot * pubs.length) / limit) + fixture) % pubs.length]);
  }));
  return rows.filter((row) => !row.id.startsWith("sport-fixture-") || kept.has(row));
}

/** Count the pub listings the Tonight page can display from this feed. */
export function tonightPubListingCount(
  rows: readonly WhatsOnRow[],
  now: number = Date.now(),
): number {
  return dedupeRows(filterTonightPubSurfaceRows(rows, now)).length;
}

/** One list: What's-On plus eligible Out events, newest observation wins a clash. */
export function mergeTonightListingRows(
  whatsOnRows: readonly WhatsOnRow[],
  outEvents: readonly WhatsOnRow[],
  now: number = Date.now(),
  whatsOnStatus: TonightWhatsOnStatus = whatsOnRows.length > 0 ? "ready" : "empty",
  withdrawn: readonly string[] = [],
): WhatsOnRow[] {
  // Out is a fallback. Wait for the first What's-On answer, including a failed read.
  if (whatsOnStatus === "idle") return [];
  const pubs = whatsOnStatus === "ready" ? filterTonightPubSurfaceRows(whatsOnRows, now) : [];
  const events = filterTonightPubSurfaceRows(outEvents, now);
  return dedupeRows([...pubs, ...events]).filter((row) => !withdrawn.includes(row.sourceId ?? "")).sort((a, b) => compareListingStartState(a, b, now));
}
