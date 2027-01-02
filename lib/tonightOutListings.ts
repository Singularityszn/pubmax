import { compareListingStartState, listingHasStarted } from "@/lib/listingTiming";
import type { OutResponse } from "@/lib/out/types";
import { canonicalOutVenueId, outRowHasPintBefore } from "@/lib/out/venueId";
import {
  OPEN_FOOTBALL_SOURCE_MAX_AGE_MS,
  dedupeRows,
  filterNotPast,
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
            "observedAt" | "listingsStatus" | "listingsReason" | "venueMatch"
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
 * Deals use their age caption. OpenFootball fixtures use their 48-hour source
 * expiry. Other rows require a source check within the last day.
 */
export function isTonightCheckedRow(row: WhatsOnRow, now: number = Date.now()): boolean {
  if (row.kind === "deal") return true;
  const observed = Date.parse(row.observedAt);
  if (!Number.isFinite(observed)) return false;
  const maxAge = row.kind === "sport" && row.id.startsWith("sport-fixture-of-")
    ? OPEN_FOOTBALL_SOURCE_MAX_AGE_MS
    : TONIGHT_READ_MAX_AGE_MS;
  return now - observed <= maxAge;
}

/** Past-guarded, recently checked pub rows, or a theatre row with a pint before. */
export function filterTonightPubSurfaceRows(
  rows: readonly WhatsOnRow[],
  now: number = Date.now(),
): WhatsOnRow[] {
  // An unloaded map shard must not hide a venue that the listings service matched.
  return filterNotPast([...rows], now).filter(
    (row) => (canonicalOutVenueId(row.venueId) !== null || outRowHasPintBefore(row)) && isTonightCheckedRow(row, now)
      && (!listingHasStarted(row, now) || Boolean(row.endsAt)),
  ).sort((a, b) => compareListingStartState(a, b, now));
}

const PUBS_PER_FIXTURE = 3;

/**
 * One match is on at every pub that shows sport, so a match night would bury
 * everything else. Keep a few pubs for each match: the first ones when the rows
 * are already nearest first, otherwise an even spread.
 */
export function limitFixturePubs(rows: WhatsOnRow[], nearestFirst = false): WhatsOnRow[] {
  const fixtures = new Map<string, WhatsOnRow[]>();
  for (const row of rows) {
    if (!row.id.startsWith("sport-fixture-")) continue;
    const key = `${row.title}|${row.startsAt}`;
    const pubs = fixtures.get(key);
    if (pubs) pubs.push(row);
    else fixtures.set(key, [row]);
  }
  const kept = new Set([...fixtures.values()].flatMap((pubs, fixture) => {
    if (nearestFirst || pubs.length <= PUBS_PER_FIXTURE) return pubs.slice(0, PUBS_PER_FIXTURE);
    return Array.from({ length: PUBS_PER_FIXTURE }, (_, slot) =>
      pubs[(Math.floor((slot * pubs.length) / PUBS_PER_FIXTURE) + fixture) % pubs.length]);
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
): WhatsOnRow[] {
  // Out is a fallback. Wait for the first What's-On answer, including a failed read.
  if (whatsOnStatus === "idle") return [];
  const pubs = whatsOnStatus === "ready" ? filterTonightPubSurfaceRows(whatsOnRows, now) : [];
  const events = filterTonightPubSurfaceRows(outEvents, now);
  return dedupeRows([...pubs, ...events]).sort((a, b) => compareListingStartState(a, b, now));
}
