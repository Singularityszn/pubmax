import { lastOf } from "@/lib/tuple";

// Retry policy for the city enrichment command (`npm run enrich:city`): a venue
// whose search failed is recorded in `deferred`, keyed by its OSM id and owed a
// retry with bounded backoff, so no pub is ever passed over in silence.

/**
 * Queries one venue may ever cost. Three attempts, then terminal: a pub whose
 * site answers nothing twice is evidence about that site, and a fourth attempt
 * spends budget that a pub nobody has looked at would use better.
 */
export const MAX_VENUE_ATTEMPTS = 3;

/**
 * Backoff before a deferred venue may be attempted again, by attempts already
 * made. The first two steps let a same-night re-run pick the venue up, and the
 * last one holds it back a full day.
 */
export const VENUE_RETRY_BACKOFF_MS = [30 * 60_000, 6 * 60 * 60_000, 24 * 60 * 60_000] as const;

/**
 * How much of a backoff step jitter may take OFF it, as a fraction.
 *
 * Every venue a single failed batch defers is stamped at the same instant, so
 * without this they share one `retryAfter` to the millisecond: they come due
 * together, are retried together, and burn an attempt each against whatever
 * was still down. Three venues failing on one Edinburgh night is exactly that
 * shape (production, 2026-09-06 03:15Z).
 *
 * The jitter SUBTRACTS, so a venue is never held back longer than the table
 * says and the band is [step * (1 - ratio), step]. It is DERIVED from the
 * venue's own id and attempt count rather than drawn at random, because a
 * retry time nobody can reproduce is one nobody can reason about during an
 * incident, and a deterministic offset spreads a batch just as well.
 */
export const VENUE_RETRY_JITTER_RATIO = 0.25;

/** Bounded lists. Operational state is not an archive, and a row has a size. */
export const MAX_DEFERRED_VENUES = 50;
export const MAX_TERMINAL_VENUES = 50;

/**
 * Is this failure about US rather than about the venue we asked after?
 *
 * An exhausted gateway budget or absent credentials mean the question was
 * never put, so it may not spend the venue's attempts. Everything else - a
 * timeout, a gateway 5xx, malformed output - is a venue we asked about and
 * could not read, which is exactly what a bounded retry is for.
 */
export function runLevelFailure(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const record = error as { code?: unknown; name?: unknown };
  if (record.name === "AbortError") return true;
  return (
    record.code === "SEARCH_GATEWAY_BUDGET_EXHAUSTED" ||
    record.code === "SEARCH_PROVIDER_NOT_CONFIGURED"
  );
}

export type DeferredVenue = {
  /** OSM id, because an index names a different pub after every pack rebuild. */
  osmId: string;
  attempts: number;
  lastError: string;
  firstFailedAt: string;
  retryAfter: string;
};

type TerminalVenue = {
  osmId: string;
  attempts: number;
  lastError: string;
  failedAt: string;
};

export type CityEnrichmentCheckpoint = {
  deferred: DeferredVenue[];
  terminal: TerminalVenue[];
  updatedAt: string;
};

function iso(now: number): string {
  return new Date(now).toISOString();
}

function boundedList<T>(items: T[], cap: number): T[] {
  // Keep the NEWEST entries: an operator reading this row is answering about
  // tonight, and an unbounded list is a row that eventually refuses to store.
  return items.length <= cap ? items : items.slice(items.length - cap);
}

export function venueRetryDue(entry: DeferredVenue, now: number): boolean {
  const due = Date.parse(entry.retryAfter);
  // An unreadable stamp reads as DUE. A retry we cannot date is owed sooner
  // rather than never, and the attempt cap still bounds what it can cost.
  return !Number.isFinite(due) || due <= now;
}

/** The nominal step for this attempt: the CEILING of the jitter band. */
export function backoffMsForAttempts(attempts: number): number {
  const step = Math.min(Math.max(attempts, 1), VENUE_RETRY_BACKOFF_MS.length) - 1;
  return VENUE_RETRY_BACKOFF_MS[step] ?? lastOf(VENUE_RETRY_BACKOFF_MS);
}

/**
 * A fraction in [0, 1) derived from the venue and the attempt. FNV-1a over the
 * two, because the ids in one batch are consecutive OSM node numbers and a
 * cheaper mix would leave them adjacent in the band as well as in time.
 */
function retryJitterFraction(osmId: string, attempts: number): number {
  const key = `${osmId}:${attempts}`;
  let hash = 0x811c9dc5;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash / 0x100000000;
}

/**
 * The backoff one venue really waits: its step, less a deterministic slice of
 * up to `VENUE_RETRY_JITTER_RATIO` of it. Two venues deferred by the same
 * failed batch therefore come due minutes apart rather than together, and
 * neither ever waits longer than the table promises.
 */
export function jitteredBackoffMs(osmId: string, attempts: number): number {
  const base = backoffMsForAttempts(attempts);
  const reduction = base * VENUE_RETRY_JITTER_RATIO * retryJitterFraction(osmId, attempts);
  return Math.max(0, Math.round(base - reduction));
}

function withoutOsmId<T extends { osmId: string }>(items: T[], osmId: string): T[] {
  return items.filter((entry) => entry.osmId !== osmId);
}

/**
 * A venue that answered. Its deferred entry leaves with the answer, because a
 * pub that has just been read is not owed a retry.
 */
export function recordVenueSuccess(
  checkpoint: CityEnrichmentCheckpoint,
  options: { osmId: string; now: number },
): CityEnrichmentCheckpoint {
  return {
    ...checkpoint,
    deferred: withoutOsmId(checkpoint.deferred, options.osmId),
    updatedAt: iso(options.now),
  };
}

export type VenueFailureRecord = {
  checkpoint: CityEnrichmentCheckpoint;
  outcome: "deferred" | "terminal";
  attempts: number;
};

/**
 * A venue whose search failed. It is DEFERRED with backoff until it has spent
 * `MAX_VENUE_ATTEMPTS`, then TERMINAL, which is a recorded refusal rather than
 * a disappearance: `requeueTerminalVenues` is the way back. `maxVenues`
 * bounds each list, and defaults to `MAX_DEFERRED_VENUES` and
 * `MAX_TERMINAL_VENUES`.
 */
export function recordVenueFailure(
  checkpoint: CityEnrichmentCheckpoint,
  options: { osmId: string; error: string; now: number; maxVenues?: number },
): VenueFailureRecord {
  const existing = checkpoint.deferred.find((entry) => entry.osmId === options.osmId);
  const attempts = (existing?.attempts ?? 0) + 1;
  const firstFailedAt = existing?.firstFailedAt || iso(options.now);
  const rest = withoutOsmId(checkpoint.deferred, options.osmId);

  if (attempts >= MAX_VENUE_ATTEMPTS) {
    return {
      outcome: "terminal",
      attempts,
      checkpoint: {
        ...checkpoint,
        deferred: rest,
        terminal: boundedList(
          [
            ...withoutOsmId(checkpoint.terminal, options.osmId),
            { osmId: options.osmId, attempts, lastError: options.error, failedAt: iso(options.now) },
          ],
          options.maxVenues ?? MAX_TERMINAL_VENUES,
        ),
        updatedAt: iso(options.now),
      },
    };
  }

  return {
    outcome: "deferred",
    attempts,
    checkpoint: {
      ...checkpoint,
      deferred: boundedList(
        [
          ...rest,
          {
            osmId: options.osmId,
            attempts,
            lastError: options.error,
            firstFailedAt,
            retryAfter: iso(options.now + jitteredBackoffMs(options.osmId, attempts)),
          },
        ],
        options.maxVenues ?? MAX_DEFERRED_VENUES,
      ),
      updatedAt: iso(options.now),
    },
  };
}

/**
 * The retry path a terminal failure is recorded with. An operator asks for one
 * venue by OSM id, or for all of them, and each returns to the deferred list
 * due immediately with its attempt count reset. `maxVenues` bounds the
 * deferred list, and defaults to `MAX_DEFERRED_VENUES`.
 */
export function requeueTerminalVenues(
  checkpoint: CityEnrichmentCheckpoint,
  options: { now: number; osmIds?: string[]; maxVenues?: number },
): { checkpoint: CityEnrichmentCheckpoint; requeued: string[] } {
  const wanted = options.osmIds?.length ? new Set(options.osmIds) : null;
  const moving = checkpoint.terminal.filter((entry) => !wanted || wanted.has(entry.osmId));
  if (moving.length === 0) return { checkpoint, requeued: [] };
  const movingIds = new Set(moving.map((entry) => entry.osmId));
  return {
    requeued: moving.map((entry) => entry.osmId),
    checkpoint: {
      ...checkpoint,
      terminal: checkpoint.terminal.filter((entry) => !movingIds.has(entry.osmId)),
      deferred: boundedList(
        [
          ...checkpoint.deferred.filter((entry) => !movingIds.has(entry.osmId)),
          ...moving.map((entry) => ({
            osmId: entry.osmId,
            attempts: 0,
            lastError: entry.lastError,
            firstFailedAt: iso(options.now),
            retryAfter: iso(options.now),
          })),
        ],
        options.maxVenues ?? MAX_DEFERRED_VENUES,
      ),
      updatedAt: iso(options.now),
    },
  };
}
