import "server-only";

// Shared dual-backend seam utilities for *Store modules: backend selection,
// PostgREST schema-miss detection, deduped memory-fallback warnings, and an
// optional try/catch wrapper for fail-soft reads. Adopt incrementally — each
// store keeps its own interface, empty sentinels, and domain logic.

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  isSupabaseConfigured,
  requireSupabaseAdmin,
  requiresSupabaseStore,
} from "@/lib/supabase";

/** Normalise unknown thrown values to a log-safe string. */
export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Single seam: durable Supabase when env keys exist, process-memory otherwise.
 *
 * A deployment that REQUIRES a durable store never falls back. `isSupabaseConfigured()`
 * is not "a URL and a key are set": it applies a key-role check, so a key rotated into
 * the wrong format (a publishable key, or an anon JWT pasted into
 * SUPABASE_SERVICE_ROLE_KEY) reads as unconfigured while the deploy stays otherwise
 * healthy, and every write would answer 200 and evaporate on the next cold start.
 * The guard used to be the caller's, one `assertServerEnv()` line per route, and 63 of
 * 116 mutating routes carried none. It is the seam's now.
 */
export function selectStore<T>(memory: T, supabase: T): T {
  if (isSupabaseConfigured()) return supabase;
  if (requiresSupabaseStore()) {
    throw new Error(
      "[storeBackend] durable store required in production; refusing process-memory fallback",
    );
  }
  return memory;
}

/**
 * Factory for a plain-dual-backend store: curries `selectStore` into the
 * zero-arg getter every such store already hand-writes as
 * `export function xStore() { return selectStore(memoryX, supabaseX); }`.
 * Saves that one boilerplate line per store; decides nothing selectStore
 * did not already decide.
 *
 * Scope is deliberately narrow, matching selectStore: no error catching, no
 * table-name inference, no query generation, no authorization. A store with
 * extra write-path policy (schema-miss guards, admin checks) keeps composing
 * runStoreOp / createFailSoftGuard directly around its own memory/supabase
 * implementations - this factory only replaces the final selection wrapper.
 */
export function createDualBackendStore<T>(memory: T, supabase: T): () => T {
  return () => selectStore(memory, supabase);
}

/**
 * The repeated `function admin() { return requireSupabaseAdmin(); }` wrapper
 * every Supabase-backed store implementation calls at each operation — a thin,
 * lazy indirection so the client is resolved per-call (not captured at module
 * load, before env vars / mocks are in place). Shared here so stores don't each
 * redeclare an identical one-liner.
 */
export function admin(): SupabaseClient {
  return requireSupabaseAdmin();
}

/**
 * Ids one PostgREST `.in(...)` may carry. The list travels in the request line
 * and comes back in a response header. Past about 16 KB the gateway or Node's
 * fetch refuses it, which is near 400 uuids.
 */
const IN_LIST_CHUNK = 100;
const IN_LIST_READS_AT_ONCE = 4;

/**
 * Read the rows for a long id list in chunks, a few at a time, in chunk order.
 * The first failed chunk fails the whole read and no later chunk starts. An
 * aborted `signal` does the same, when `read` hands that signal to its request.
 * A returned answer therefore holds every chunk. It does not page: one request
 * still gets at most the server's max-rows, so `read` pages when a chunk can
 * hold more rows than that.
 */
export async function readInChunks<T>(
  values: readonly string[],
  read: (chunk: string[]) => PromiseLike<T[]>,
  signal?: AbortSignal,
): Promise<T[]> {
  const chunks: string[][] = [];
  for (let at = 0; at < values.length; at += IN_LIST_CHUNK) {
    chunks.push(values.slice(at, at + IN_LIST_CHUNK));
  }
  const answers: T[][] = new Array(chunks.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && !signal?.aborted && next < chunks.length) {
      const at = next;
      next += 1;
      try {
        answers[at] = await read(chunks[at]!);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(IN_LIST_READS_AT_ONCE, chunks.length) }, worker));
  signal?.throwIfAborted();
  return answers.flat();
}

type VenueIdFilterable = {
  eq(column: string, value: string): unknown;
  in(column: string, values: readonly string[]): unknown;
};

/**
 * Narrow a query to rows stored under any of a venue's ids (lib/venueAliases.ts
 * `storedVenueIds`, current id first). A venue with no former id keeps the
 * equality filter it always had. Both filters return the same builder type, so
 * the query keeps its own type.
 */
export function whereVenueIdIn<Q>(query: Q, venueIds: readonly string[]): Q {
  const builder = query as unknown as VenueIdFilterable;
  const [only] = venueIds;
  return (
    venueIds.length === 1 && only !== undefined
      ? builder.eq("venue_id", only)
      : builder.in("venue_id", venueIds)
  ) as Q;
}

/**
 * Of rows found across a venue's stored ids, the one under the earliest id, so
 * a row under the current id wins over one under a former id. The rule the
 * memory stores follow by walking `storedVenueIds` in order.
 */
export function rowUnderCurrentVenueId<R extends { venue_id?: unknown }>(
  rows: readonly R[],
  venueIds: readonly string[],
): R | null {
  let best: R | null = null;
  let bestIndex = Number.POSITIVE_INFINITY;
  for (const row of rows) {
    const index = venueIds.indexOf(String(row.venue_id));
    if (index !== -1 && index < bestIndex) {
      best = row;
      bestIndex = index;
    }
  }
  return best;
}

/** Postgres unique_violation (23505): a duplicate insert racing an existing
 *  row — the idempotent-success case for toggle/insert-if-absent writes. */
export function isUniqueViolation(error: { code?: string } | null | undefined): boolean {
  return error?.code === "23505";
}

/** Postgres foreign_key_violation (23503): the referenced row doesn't exist
 *  (e.g. a reaction/comment on a demo seed not present in pint_drops). */
export function isForeignKeyViolation(error: { code?: string } | null | undefined): boolean {
  return error?.code === "23503";
}

/**
 * PostgREST (PGRST205) and Postgres (42P01) signals that a public table is absent.
 * Most stores rethrow only the message, so the table's name in it is the test.
 * "schema cache" alone is not one: PostgREST says that when it cannot reach the
 * database (PGRST002), and for a missing column or function.
 */
export function isMissingTableSchema(
  err: unknown,
  tables: string | readonly string[],
): boolean {
  const group = (Array.isArray(tables) ? tables : [tables]).join("|");
  return new RegExp(
    `Could not find the table 'public\\.(${group})'|relation "public\\.(${group})" does not exist`,
    "i",
  ).test(errorMessage(err));
}

/** Curry a schema-miss predicate for a store's table(s). */
export function missingTables(...tables: string[]): (err: unknown) => boolean {
  return (err) => isMissingTableSchema(err, tables);
}

type SchemaMissWarner = (context: string, err: unknown) => void;

/**
 * Deduped console.warn when a Supabase table is missing and the caller's
 * schema-miss policy is invoked. That policy may use memory outside production
 * or fail closed in production, so the log must not promise a fallback.
 */
function createSchemaMissWarner(
  storeTag: string,
  migrationHint: string,
): { warn: SchemaMissWarner; resetWarnings: () => void } {
  const seen = new Set<string>();
  return {
    warn(context, err) {
      if (seen.has(context)) return;
      seen.add(context);
      console.warn(
        `[${storeTag}] ${context} durable table missing — applying schema-miss policy (${migrationHint}):`,
        errorMessage(err),
      );
    },
    resetWarnings() {
      seen.clear();
    },
  };
}

type RunStoreOpOptions<T> = {
  /** Label for logs and deduped schema-miss warns (e.g. "read", "confirm"). */
  context: string;
  run: () => Promise<T>;
  /** When set, schema-miss routes here instead of onError / rethrow. */
  onSchemaMiss?: () => Promise<T>;
  isSchemaMiss?: (err: unknown) => boolean;
  warnSchemaMiss?: SchemaMissWarner;
  /** Fail-soft path for non-schema errors. When omitted, non-schema errors rethrow. */
  onError?: (err: unknown) => T | Promise<T>;
  /** When onError is used, optional `[tag] message` log line before the fallback. */
  logError?: { tag: string; message: string };
};

/**
 * Wrap a Supabase store operation: try `run`, on schema-miss optionally warn +
 * delegate to memory, on other errors optionally log + return a soft fallback,
 * otherwise rethrow (for write paths that must surface failure).
 */
async function runStoreOp<T>(opts: RunStoreOpOptions<T>): Promise<T> {
  try {
    return await opts.run();
  } catch (err) {
    if (opts.isSchemaMiss?.(err) && opts.onSchemaMiss) {
      opts.warnSchemaMiss?.(opts.context, err);
      return opts.onSchemaMiss();
    }
    if (opts.onError) {
      if (opts.logError) {
        console.error(
          `[${opts.logError.tag}] ${opts.logError.message}:`,
          errorMessage(err),
        );
      }
      return opts.onError(err);
    }
    throw err;
  }
}

/** A single fail-soft operation for a guard: everything a store op still varies. */
type GuardedOp<T> = {
  /** Label for logs and deduped schema-miss warns (e.g. "confirm", "read"). */
  context: string;
  run: () => Promise<T>;
  /** When set, schema-miss warns (deduped) then routes here instead of rethrow. */
  onSchemaMiss?: () => Promise<T>;
  /** Fail-soft path for non-schema errors. When omitted, non-schema errors rethrow. */
  onError?: (err: unknown) => T | Promise<T>;
  /** Optional `[tag] <message>` log line before an onError fallback (tag bound). */
  message?: string;
};

export type FailSoftGuard = {
  /**
   * Run a Supabase op with this guard's bound schema-miss predicate + deduped
   * warner + log tag. Behaviour-identical to calling `runStoreOp` with those
   * three fields spelled out on every call — it just stops each op repeating them.
   */
  guard<T>(op: GuardedOp<T>): Promise<T>;
  /** Reset the deduped schema-miss warnings — test-only. */
  resetWarnings: () => void;
};

/**
 * Bind the per-store fail-soft constants once — the log/warn tag, the durable
 * table(s) whose absence routes to the memory fallback, and the migration hint —
 * and hand back a `guard` that wraps each op. Collapses the boilerplate every
 * fail-soft store otherwise repeats on every `runStoreOp` call (isSchemaMiss,
 * warnSchemaMiss, logError.tag). No behaviour change: `guard` forwards to
 * `runStoreOp` with exactly the values a hand-rolled call would pass.
 */
export function createFailSoftGuard(opts: {
  /** Log/warn tag, e.g. "community-price". */
  tag: string;
  /** Durable table name(s) whose absence routes to `onSchemaMiss`. */
  tables?: string | readonly string[];
  /** Human hint shown in the schema-miss warning, e.g. "apply migration 0025". */
  migrationHint?: string;
}): FailSoftGuard {
  const { warn, resetWarnings } = createSchemaMissWarner(opts.tag, opts.migrationHint ?? "");
  const tables = opts.tables;
  const isSchemaMiss = tables === undefined ? undefined : (err: unknown) => isMissingTableSchema(err, tables);
  return {
    resetWarnings,
    guard(op) {
      return runStoreOp({
        context: op.context,
        run: op.run,
        isSchemaMiss,
        warnSchemaMiss: warn,
        onSchemaMiss: op.onSchemaMiss,
        onError: op.onError,
        logError: op.message ? { tag: opts.tag, message: op.message } : undefined,
      });
    },
  };
}
export function isMissingDatabaseFunction(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const code = (error as { code?: unknown }).code;
  if (code === "PGRST202" || code === "42883") return true;
  const message = (error as { message?: unknown }).message;
  return typeof message === "string" && /could not find the function/i.test(message);
}

