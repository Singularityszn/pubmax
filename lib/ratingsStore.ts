// Ratings store (PRD E3). ONE store interface, TWO implementations
// (process-memory + Supabase public.drink_ratings / public.venue_ratings) —
// the exact dual-backend seam pattern as notificationsStore: Supabase when env
// keys exist, process-memory otherwise, chosen at the single ratingsStore()
// seam.
//
// Contract:
//   • rate() is an UPSERT on (ref, handle): a handle's latest vote REPLACES
//     its old one (never a second row), and the timestamp refreshes so recency
//     windows see the re-cast. rate() THROWS on storage failure — a vote the
//     user cast must not silently vanish (the route maps that to a 503).
//   • summaryFor() is a fail-soft READ: an outage renders as "no ratings yet",
//     never a 500 on a menu. It rejects when the ids a pub's votes are stored
//     under cannot be read (the route maps that to a 503).
//
// Identity is the self-asserted handle (no auth) — the same trust posture as
// reactions/comments/notifications: a star rating is already-public,
// low-sensitivity signal. Noted honestly here, in the route, and in migration
// 0020. When auth ownership merges, gate writes on auth.uid().
//
// All the MATHS (Bayesian prior, vote floor, recency, ranking) lives in the
// pure lib/ratings.ts — this file only moves raw votes in and out of storage.
// The store is the impure seam, so Date.now() is allowed HERE (not in
// lib/ratings.ts).

import {
  aggregateRatings,
  type RatingKind,
  type RatingRecord,
  type RatingSummary,
  type RatingValue,
} from "@/lib/ratings";
import { identityHandleStore } from "@/lib/identityHandleStore";
import { normalizeHandle } from "@/lib/profiles";
import { requireVenueAliasResolver } from "@/lib/venueAliases";
import {
  admin,
  createSchemaMissWarner,
  missingTables,
  onMissingDurableWrite,
  selectStore,
} from "@/lib/storeBackend";

export { isRatingKind } from "@/lib/ratings";

type RateInput = {
  kind: RatingKind;
  /** The item key: a drink ref, or (kind "venue") the venue id itself. */
  ref: string;
  /** The venue the drink lives at — stored alongside drink votes when known. */
  venueId?: string;
  handle: string;
  rating: RatingValue;
};

export type RatingsStore = {
  countDrinkReviews(ownerHandle: string): Promise<number>;
  countPubReviews(ownerHandle: string): Promise<number>;
  /** Upsert one handle's rating of one item; returns the item's fresh
   *  summary. THROWS on storage failure (the route maps it to 503). */
  rate(input: RateInput): Promise<RatingSummary>;
  /** Batch summaries for a list of refs. Fail-soft: an unknown ref maps to
   *  the honest empty summary; a storage error returns all-empty. */
  summaryFor(kind: RatingKind, refs: string[]): Promise<Record<string, RatingSummary>>;
};

const TABLES: Record<RatingKind, { table: string; refColumn: string }> = {
  drink: { table: "drink_ratings", refColumn: "drink_ref" },
  venue: { table: "venue_ratings", refColumn: "venue_id" },
};

const isMissingRatingsSchema = missingTables("drink_ratings", "venue_ratings");
const { warn: warnSchemaMiss } = createSchemaMissWarner(
  "ratings",
  "apply migration 0020",
);

const EMPTY_SUMMARY: RatingSummary = {
  average: null,
  bayesian: null,
  count: 0,
  shown: false,
};

function emptySummaries(refs: string[]): Record<string, RatingSummary> {
  const out: Record<string, RatingSummary> = {};
  for (const ref of refs) out[ref] = { ...EMPTY_SUMMARY };
  return out;
}

// Guard the untyped supabase-js projection (rows come back as unknown for the
// dynamic column select). A malformed row — non-object, missing ref, a
// non-numeric rating, or a non-string timestamp — is SKIPPED rather than
// coerced into a bogus vote; a well-formed row normalises exactly as before.
function normalizeRatingRow(
  r: unknown,
  refColumn: string,
): { ref: string; handle: string; rating: number; createdAt: string } | null {
  if (typeof r !== "object" || r === null) return null;
  const row = r as Record<string, unknown>;
  const ref = row[refColumn];
  const rating = row.rating;
  const createdAt = row.created_at;
  if (typeof ref !== "string" || ref === "") return null;
  if (typeof rating !== "number" || !Number.isFinite(rating)) return null;
  if (typeof createdAt !== "string" || createdAt === "") return null;
  return { ref, handle: typeof row.handle === "string" ? row.handle : "", rating, createdAt };
}

/**
 * Each requested ref with every ref its votes may be stored under, current
 * first. A venue's votes follow its former ids; a drink ref is its own.
 */
async function storedRefsByRef(
  kind: RatingKind,
  refs: readonly string[],
): Promise<Map<string, string[]>> {
  if (kind !== "venue") return new Map(refs.map((ref) => [ref, [ref]]));
  const aliases = await requireVenueAliasResolver();
  return new Map(refs.map((ref) => [ref, aliases.storedIds(ref)]));
}

/** One vote per handle across a venue's stored refs, the freshest cast winning. */
function newestVotePerHandle(
  rows: Array<{ handle: string; rating: number; createdAt: string }>,
): RatingRecord[] {
  const byHandle = new Map<string, RatingRecord>();
  const anonymous: RatingRecord[] = [];
  for (const row of rows) {
    const vote = { rating: row.rating, createdAt: row.createdAt };
    if (!row.handle) {
      anonymous.push(vote);
      continue;
    }
    const held = byHandle.get(row.handle);
    if (!held || row.createdAt > held.createdAt) byHandle.set(row.handle, vote);
  }
  return [...byHandle.values(), ...anonymous];
}

// ── Supabase implementation ──────────────────────────────────────────────────
async function countDurableRatings(ownerHandle: string, kind: RatingKind): Promise<number> {
  const identity = await identityHandleStore().wornHandles(ownerHandle);
  const handles = [...new Set([normalizeHandle(ownerHandle), ...(identity?.handles ?? [])])].filter(Boolean);
  if (!handles.length) return 0;
  const refs = new Set<string>();
  let afterId: string | undefined;
  for (;;) {
    let query = (kind === "drink" ? admin().from("drink_ratings").select("id,drink_ref") : admin().from("venue_ratings").select("id,venue_id"))
      .in("handle", handles).order("id", { ascending: true }).limit(500);
    if (afterId) query = query.gt("id", afterId);
    const { data, error } = await query;
    if (error) throw new Error(error.message);
    if (data === null) throw new Error("Rating count unavailable");
    if (!data.length) break;
    const rows = data as unknown as Array<{ id: string; drink_ref?: string; venue_id?: string }>;
    for (const row of rows) {
      const ref = kind === "drink" ? row.drink_ref : row.venue_id;
      if (ref) refs.add(ref);
    }
    afterId = rows[rows.length - 1]!.id;
  }
  return countRatingRefs(refs, kind);
}

async function countRatingRefs(refs: Iterable<string>, kind: RatingKind): Promise<number> {
  if (kind === "drink") return new Set(refs).size;
  const aliases = await requireVenueAliasResolver();
  return new Set([...refs].map((ref) => aliases.canonical(ref)).filter(Boolean)).size;
}

const supabaseRatingsStore: RatingsStore = {
  countDrinkReviews: (handle) => countDurableRatings(handle, "drink"),
  countPubReviews: (handle) => countDurableRatings(handle, "venue"),
  async rate(input) {
    const handle = normalizeHandle(input.handle);
    if (!handle) throw new Error("A rating needs a handle.");
    const { table, refColumn } = TABLES[input.kind];
    // A vote is not stored when its answer cannot be read.
    await storedRefsByRef(input.kind, [input.ref]);
    const row: Record<string, unknown> = {
      [refColumn]: input.ref,
      handle,
      rating: input.rating,
      // Refresh on re-rate so recency windows see the latest cast.
      created_at: new Date().toISOString(),
    };
    if (input.kind === "drink") row.venue_id = input.venueId ?? null;
    try {
      const { error } = await admin()
        .from(table)
        .upsert(row, { onConflict: `${refColumn},handle` });
      if (error) throw new Error(error.message);
    } catch (err) {
      if (isMissingRatingsSchema(err)) {
        warnSchemaMiss("rate", err);
        // Off production only: a rating held in one instance's memory is gone
        // on the next cold start, so production refuses instead of answering 200.
        return onMissingDurableWrite({
          storeTag: "ratings",
          migrationHint: "apply the ratings migration",
          fallback: () => memoryRatingsStore.rate(input),
        });
      }
      throw err;
    }
    const summaries = await this.summaryFor(input.kind, [input.ref]);
    return summaries[input.ref] ?? { ...EMPTY_SUMMARY };
  },

  async summaryFor(kind, refs) {
    if (refs.length === 0) return {};
    const { table, refColumn } = TABLES[kind];
    const storedRefs = await storedRefsByRef(kind, refs);
    try {
      // Dynamic column → widen to `string` so the supabase-js typed-select
      // parser treats it as a plain projection (rows come back untyped, which
      // is exactly what the Record<string, unknown> mapping below expects).
      const columns: string = `${refColumn}, handle, rating, created_at`;
      const { data, error } = await admin()
        .from(table)
        .select(columns)
        .in(refColumn, [...new Set([...storedRefs.values()].flat())]);
      if (error) throw new Error(error.message);
      const rows = (data ?? [])
        .map((r) => normalizeRatingRow(r, refColumn))
        .filter((row): row is NonNullable<ReturnType<typeof normalizeRatingRow>> => row !== null);
      const now = Date.now();
      const out: Record<string, RatingSummary> = {};
      for (const [ref, stored] of storedRefs) {
        const votes = newestVotePerHandle(rows.filter((row) => stored.includes(row.ref)));
        out[ref] = aggregateRatings(votes, { now });
      }
      return out;
    } catch (err) {
      if (isMissingRatingsSchema(err)) {
        warnSchemaMiss("summaryFor", err);
        return memoryRatingsStore.summaryFor(kind, refs);
      }
      console.error(
        "[ratings] summaryFor failed — returning empty summaries:",
        err instanceof Error ? err.message : err,
      );
      return emptySummaries(refs);
    }
  },
};

// ── In-memory implementation ─────────────────────────────────────────────────
// Map<kind, Map<ref, Map<handle, RatingRecord>>> — the inner map IS the upsert
// semantics (one live vote per handle per item). Resets on restart — right for
// dev/demo/test.
const memoryVotes: Record<RatingKind, Map<string, Map<string, RatingRecord>>> = {
  drink: new Map(),
  venue: new Map(),
};

async function countMemoryRatings(ownerHandle: string, kind: RatingKind): Promise<number> {
  const identity = await identityHandleStore().wornHandles(ownerHandle);
  const handles = new Set([normalizeHandle(ownerHandle), ...(identity?.handles ?? [])]);
  const refs = [...memoryVotes[kind]].filter(([, votes]) => [...votes.keys()].some((handle) => handles.has(handle))).map(([ref]) => ref);
  return countRatingRefs(refs, kind);
}

export const memoryRatingsStore: RatingsStore = {
  countDrinkReviews: (handle) => countMemoryRatings(handle, "drink"),
  countPubReviews: (handle) => countMemoryRatings(handle, "venue"),
  async rate(input) {
    const handle = normalizeHandle(input.handle);
    if (!handle) throw new Error("A rating needs a handle.");
    await storedRefsByRef(input.kind, [input.ref]);
    const byRef = memoryVotes[input.kind];
    const votes = byRef.get(input.ref) ?? new Map<string, RatingRecord>();
    votes.set(handle, {
      rating: input.rating,
      createdAt: new Date().toISOString(),
    });
    byRef.set(input.ref, votes);
    const summaries = await this.summaryFor(input.kind, [input.ref]);
    return summaries[input.ref] ?? { ...EMPTY_SUMMARY };
  },

  async summaryFor(kind, refs) {
    const now = Date.now();
    const storedRefs = await storedRefsByRef(kind, refs);
    const out: Record<string, RatingSummary> = {};
    for (const [ref, stored] of storedRefs) {
      const rows = stored.flatMap((storedRef) =>
        [...(memoryVotes[kind].get(storedRef)?.entries() ?? [])].map(([handle, vote]) => ({
          handle,
          ...vote,
        })),
      );
      out[ref] = aggregateRatings(newestVotePerHandle(rows), { now });
    }
    return out;
  },
};

/** The single backend selection point (mirrors the other stores). */
export function ratingsStore(): RatingsStore {
  return selectStore(memoryRatingsStore, supabaseRatingsStore);
}

/** Test-only: clear the in-memory vote maps between cases. */
export function __resetMemoryRatings(): void {
  memoryVotes.drink.clear();
  memoryVotes.venue.clear();
}
