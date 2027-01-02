import "server-only";

// Durable-or-memory backing for official-API What's-On rows. The scheduled
// route (app/api/cron/refresh-whats-on) writes refreshed What's-On rows HERE,
// and the read side (lib/whatsOnListings.server.ts) reads them
// store-first, falling back to the committed public/data/whats_on files so
// nothing breaks when the store is empty or unavailable.
//
// WHY a store and not the committed file: on Vercel the serverless filesystem
// is read-only, so a cron cannot rewrite the checked-in feeds. Same dual-backend
// seam as lib/weatherSnapshotStore.ts: Supabase when env keys exist,
// process-memory otherwise, chosen at the single whatsOnListingStore() seam.
//
// One row per listing id. replaceKind swaps every row of that kind and leaves
// the others, so an events refresh cannot wipe a quiz harvest.

import {
  createFailSoftGuard,
  errorMessage,
  selectStore,
} from "@/lib/storeBackend";
import type { Json } from "@/types/database";
import { cityForPoint } from "@/lib/cityBounds.mjs";
import { isGreaterLondonLatLng } from "../scripts/whatson/quizParsers.mjs";
import {
  isSupabaseConfigured,
  requireSupabaseAdmin,
  requiresSupabaseStore,
} from "@/lib/supabase";
import {
  isWhatsOnKind,
  parseWhatsOnRows,
  type WhatsOnKind,
  type WhatsOnRow,
} from "@/lib/whatsOn";

type WhatsOnListingWriteOutcome = {
  written: number;
  failed?: true;
};

type WhatsOnListingGeneration = {
  generatedAt: string | null;
  failed?: true;
  failure?: string;
};

/** With `failed`, the rows are the kinds that were read whole. */
export type WhatsOnListingSnapshot = WhatsOnListingGeneration & {
  rows: WhatsOnRow[];
};

/**
 * Narrows a read to what the caller can serve. Sport rows fan one fixture out
 * across every screening pub, so they dominate the table; a bounded read
 * returns only the sport rows starting inside [sportStartsFrom,
 * sportStartsBefore) and leaves the rest in the store. The other kinds have no
 * start bound, because an all-day or multi-day row can start long before `now`.
 */
export type WhatsOnListingQuery = {
  listingId?: string;
  kind?: WhatsOnKind;
  /**
   * The city a reader serves. Absent means London, because every reader that
   * predates the UK refresh treats a durable row as a London row. "all" is for
   * the refresh itself, which replaces a kind across every city.
   */
  city?: string;
  /**
   * Reads only these lanes. A lane with sources keeps only that kind's rows
   * from those source labels.
   */
  lanes?: readonly WhatsOnListingLane[];
  sportStartsFrom?: number;
  sportStartsBefore?: number;
  /** Leaves out the other kinds' rows that start at or after this. A row with no start stays. */
  nonSportStartsBefore?: number;
};

export type WhatsOnListingLane = {
  kind: WhatsOnKind;
  sources?: readonly string[];
};

export type WhatsOnListingStore = {
  replaceKind(
    kind: WhatsOnKind,
    rows: WhatsOnRow[],
    generatedAt: string,
  ): Promise<WhatsOnListingWriteOutcome>;
  readAll(query?: WhatsOnListingQuery): Promise<WhatsOnListingSnapshot>;
  readGeneratedAt(): Promise<WhatsOnListingGeneration>;
};

type KindSnap = { rows: WhatsOnRow[]; generatedAt: string };

const memoryKinds = new Map<WhatsOnKind, KindSnap>();

function oldestStamp(stamps: string[]): string | null {
  if (stamps.length === 0) return null;
  return stamps.reduce((a, b) => (Date.parse(a) <= Date.parse(b) ? a : b));
}

/**
 * The city a listing is stored under: the city whose box holds its point.
 * A row with no point, or a point in no city's box, came from a London lane.
 */
export function whatsOnRowCity(row: WhatsOnRow): string {
  if (typeof row.lat !== "number" || typeof row.lng !== "number") return "london";
  const city = cityForPoint(row.lat, row.lng);
  if (city === "london" && !isGreaterLondonLatLng(row.lat, row.lng)) return "uk";
  return city ?? "uk";
}

function queryCity(query: WhatsOnListingQuery): string | null {
  return query.city === "all" ? null : (query.city ?? "london");
}

export function rowInLanes(row: WhatsOnRow, lanes: readonly WhatsOnListingLane[]): boolean {
  return lanes.some(
    (lane) => lane.kind === row.kind && (!lane.sources || lane.sources.includes(row.source.label)),
  );
}

export function matchesQuery(row: WhatsOnRow, query: WhatsOnListingQuery): boolean {
  if (query.listingId && row.id !== query.listingId) return false;
  if (query.kind && row.kind !== query.kind) return false;
  if (query.lanes && !rowInLanes(row, query.lanes)) return false;
  if (!row.startsAt) return true;
  const startsAt = Date.parse(row.startsAt);
  if (row.kind !== "sport") return query.nonSportStartsBefore === undefined || startsAt < query.nonSportStartsBefore;
  if (query.sportStartsFrom !== undefined && startsAt < query.sportStartsFrom) return false;
  if (query.sportStartsBefore !== undefined && startsAt >= query.sportStartsBefore) return false;
  return true;
}

export const memoryWhatsOnListingStore: WhatsOnListingStore = {
  async replaceKind(kind, rows, generatedAt) {
    const existing = memoryKinds.get(kind);
    if (existing && Date.parse(existing.generatedAt) > Date.parse(generatedAt)) {
      return { written: 0, failed: true };
    }
    memoryKinds.set(kind, { rows: [...rows], generatedAt });
    return { written: rows.length };
  },
  async readAll(query = {}) {
    const snaps = [...memoryKinds.values()];
    return {
      rows: snaps
        .flatMap((snap) => snap.rows)
        .filter((row) => {
          const city = queryCity(query);
          return matchesQuery(row, query) && (city === null || whatsOnRowCity(row) === city);
        }),
      generatedAt: oldestStamp(snaps.map((snap) => snap.generatedAt)),
    };
  },
  async readGeneratedAt() {
    return { generatedAt: oldestStamp([...memoryKinds.values()].map((snap) => snap.generatedAt)) };
  },
};

const TABLE = "whats_on_listings";
const GENERATIONS_TABLE = "whats_on_listing_generations";
// PostgREST silently caps one response at the project's max-rows setting
// (hosted default 1000), so the listing read pages in chunks no larger than
// that and stops on the first short page.
const READ_PAGE_ROWS = 1_000;
// startsAt can be stored as London wall clock with its offset
// ("...T20:00:00+01:00"), so the text the table compares runs up to an hour
// ahead of the instant. The table-side bound is widened past that skew and
// matchesQuery applies the exact bound after parsing.
const TEXT_BOUND_SLACK_MS = 2 * 60 * 60 * 1000;

const { guard } = createFailSoftGuard({ tag: "whats-on-listings" });

type ListingRow = {
  kind: string;
  payload: unknown;
};

type GenerationRow = {
  kind: WhatsOnKind;
  generated_at: string;
};

/** A weekly night repeats one listing id, and the table holds each id once. */
function storedIds(rows: readonly WhatsOnRow[]): string[] {
  const used = new Set<string>();
  return rows.map((row) => {
    const id = used.has(row.id) ? `${row.id}@${row.startsAt ?? row.startsDate ?? ""}` : row.id;
    used.add(id);
    return id;
  });
}

function toReplaceInput(row: WhatsOnRow, id: string): Json {
  return {
    id,
    kind: row.kind,
    payload: row,
    observed_at: row.observedAt,
    city: whatsOnRowCity(row),
  };
}

function fromRow(row: ListingRow): WhatsOnRow | null {
  const parsed = parseWhatsOnRows([row.payload], Date.now());
  return parsed[0] ?? null;
}

export const supabaseWhatsOnListingStore: WhatsOnListingStore = {
  async replaceKind(kind, rows, generatedAt) {
    return guard<WhatsOnListingWriteOutcome>({
      context: "replaceKind",
      message: "replaceKind failed - flagging degraded write",
      onError: () => ({ written: 0, failed: true }),
      run: async () => {
        const ids = storedIds(rows);
        const { data, error } = await requireSupabaseAdmin().rpc("replace_whats_on_listings", {
          p_kind: kind,
          p_rows: rows.map((row, index) => toReplaceInput(row, ids[index] ?? row.id)),
          p_generated_at: generatedAt,
        });
        if (error) throw new Error(error.message);
        const written = typeof data === "number" ? data : Number(data);
        if (!Number.isInteger(written) || written < 0) {
          throw new Error("replace_whats_on_listings returned an invalid row count");
        }
        return { written };
      },
    });
  },

  async readAll(query = {}) {
    return guard<WhatsOnListingSnapshot>({
      context: "readAll",
      message: "readAll failed - returning empty",
      onError: (error) => ({
        rows: [],
        generatedAt: null,
        failed: true as const,
        failure: errorMessage(error),
      }),
      run: async () => {
        // One kind that cannot be read must not hide the others. `failed` still
        // stands, so a refresh write or an approval check stops on it.
        const [stamp, ...kinds] = await Promise.allSettled([
          readDurableGeneratedAt(),
          ...listingReads(query),
        ]);
        const parsed: WhatsOnRow[] = [];
        for (const row of kinds.flatMap((kind) => kind.status === "fulfilled" ? kind.value : [])) {
          if (!isWhatsOnKind(row.kind)) continue;
          const next = fromRow(row);
          if (next && matchesQuery(next, query)) parsed.push(next);
        }
        const generatedAt = stamp.status === "fulfilled" ? stamp.value : null;
        const lost = [stamp, ...kinds].find((read) => read.status === "rejected");
        if (!lost) return { rows: parsed, generatedAt };
        const failure = errorMessage(lost.reason);
        console.warn(`[whats-on-listings] some listings could not be read: ${failure}`);
        return { rows: parsed, generatedAt, failed: true as const, failure };
      },
    });
  },

  async readGeneratedAt() {
    return guard<WhatsOnListingGeneration>({
      context: "readGeneratedAt",
      message: "readGeneratedAt failed - returning empty",
      onError: (error) => ({
        generatedAt: null,
        failed: true as const,
        failure: errorMessage(error),
      }),
      run: async () => ({ generatedAt: await readDurableGeneratedAt() }),
    });
  },
};

async function readDurableGeneratedAt(): Promise<string | null> {
  const { data, error } = await requireSupabaseAdmin()
    .from(GENERATIONS_TABLE)
    .select("kind, generated_at");
  if (error) throw new Error(error.message);
  return oldestStamp(
    ((data ?? []) as GenerationRow[])
      .filter((row) => isWhatsOnKind(row.kind) && typeof row.generated_at === "string")
      .map((row) => row.generated_at),
  );
}

/** One read for each kind asked for. Each is whole or rejected. */
function listingReads(query: WhatsOnListingQuery): Promise<ListingRow[]>[] {
  if (query.listingId) return [readListingPages(queryCity(query), (select) => select.eq("payload->>id", query.listingId!))];
  const city = queryCity(query);
  const lanes = query.lanes ?? (query.kind ? [{ kind: query.kind }] : undefined);
  const boundSport = (select: ListingSelect): ListingSelect => {
    let sport = select;
    if (query.sportStartsFrom !== undefined) {
      sport = sport.gte(
        "payload->>startsAt",
        new Date(query.sportStartsFrom - TEXT_BOUND_SLACK_MS).toISOString(),
      );
    }
    if (query.sportStartsBefore !== undefined) {
      sport = sport.lt(
        "payload->>startsAt",
        new Date(query.sportStartsBefore + TEXT_BOUND_SLACK_MS).toISOString(),
      );
    }
    return sport;
  };
  const boundOthers = (select: ListingSelect): ListingSelect => {
    if (query.nonSportStartsBefore === undefined) return select;
    const before = new Date(query.nonSportStartsBefore + TEXT_BOUND_SLACK_MS).toISOString();
    return select.or(`payload->>startsAt.is.null,payload->>startsAt.lt."${before}"`);
  };
  return lanes
    ? lanes.map((lane) =>
        readListingPages(city, (select) => {
          let narrowed = select.eq("kind", lane.kind);
          if (lane.sources) narrowed = narrowed.in("payload->source->>label", [...lane.sources]);
          return lane.kind === "sport" ? boundSport(narrowed) : boundOthers(narrowed);
        }),
      )
    : [
        readListingPages(city, (select) => boundOthers(select.neq("kind", "sport"))),
        readListingPages(city, (select) => boundSport(select.eq("kind", "sport"))),
      ];
}

function listingPage() {
  return requireSupabaseAdmin().from(TABLE).select("kind, payload");
}

type ListingSelect = ReturnType<typeof listingPage>;

async function readListingPages(
  city: string | null,
  narrow: (select: ListingSelect) => ListingSelect,
): Promise<ListingRow[]> {
  const listings: ListingRow[] = [];
  for (let offset = 0; ; offset += READ_PAGE_ROWS) {
    // The city filter is the contract: a durable answer is one city's answer,
    // so another city's rows cannot leak into a London read.
    const select = city === null ? listingPage() : listingPage().eq("city", city);
    const { data, error } = await narrow(select)
      .order("id", { ascending: true })
      .range(offset, offset + READ_PAGE_ROWS - 1);
    if (error) throw new Error(error.message);
    const page = data ?? [];
    listings.push(...page);
    if (page.length < READ_PAGE_ROWS) return listings;
  }
}

const unavailableProductionWhatsOnListingStore: WhatsOnListingStore = {
  async replaceKind() {
    return { written: 0, failed: true };
  },
  async readAll() {
    return { rows: [], generatedAt: null, failed: true };
  },
  async readGeneratedAt() {
    return { generatedAt: null, failed: true };
  },
};

// The unavailable store answers where selectStore would throw, and ONLY there:
// requiresSupabaseStore() is the one policy, so Playwright's keyless production
// server (PUBMAX_E2E_KEYLESS=1) reads memory plus the bundled files like every
// other store. Asking isDeployedProduction() directly skipped that escape, and
// every keyless /tonight read answered "Could not check listings."
export function whatsOnListingStore(): WhatsOnListingStore {
  if (requiresSupabaseStore() && !isSupabaseConfigured()) {
    return unavailableProductionWhatsOnListingStore;
  }
  return selectStore(memoryWhatsOnListingStore, supabaseWhatsOnListingStore);
}

/** Takes down listings their source called off, without waiting for the next refresh. A row read after that time stays. Says whether it worked. */
export async function takeDownWhatsOnListings(listingIds: readonly string[], calledOffAt: number): Promise<boolean> {
  const store = whatsOnListingStore();
  if (store === unavailableProductionWhatsOnListingStore) return false;
  if (store === memoryWhatsOnListingStore) {
    for (const [kind, snap] of memoryKinds) {
      memoryKinds.set(kind, { ...snap, rows: snap.rows.filter((row) => !listingIds.includes(row.id) || Date.parse(row.observedAt) > calledOffAt) });
    }
    return true;
  }
  return guard({
    context: "takeDown",
    message: "takeDown failed - the next refresh removes the listings",
    onError: () => false,
    run: async () => {
      const { error } = await requireSupabaseAdmin().from(TABLE).delete()
        .in("payload->>id", [...listingIds]).lte("observed_at", new Date(calledOffAt).toISOString());
      if (error) throw new Error(error.message);
      return true;
    },
  });
}

export function __resetWhatsOnListingStore(): void {
  memoryKinds.clear();
}
