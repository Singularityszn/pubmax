import "server-only";

import { randomUUID } from "node:crypto";

import type { AccountPlanRecap, PendingPlanRecap } from "@/lib/planRecap";
import { recapWords, validatePendingPlanRecap } from "@/lib/planRecap";
import {
  isMissingTableSchema,
  onMissingDurableWrite,
  selectStore,
} from "@/lib/storeBackend";
import { requireSupabaseAdmin } from "@/lib/supabase";

/**
 * Owner-scoped pending Plan recap drafts. Private only: route captions and
 * completion references, never member tokens, coordinates, or voice.
 *
 * Process-memory is the keyless / test backend. Supabase backs production so a
 * refresh can resume the same draft across serverless invocations.
 */
export type PendingPlanRecapStore = {
  list(ownerId: string): Promise<AccountPlanRecap[]>;
  getByCompletion(ownerId: string, completionId: string): Promise<AccountPlanRecap | null>;
  /**
   * Replaces only a revision named in `known`. Any other is newer and stays.
   * A caller that names none can add a draft, never replace one.
   */
  upsert(ownerId: string, recap: PendingPlanRecap, known?: string[], writeId?: string): Promise<AccountPlanRecap | "newer" | null>;
  /** Removes the draft only while it is a revision named in `known`. */
  remove(ownerId: string, completionId: string, known: string[]): Promise<boolean>;
  clearOwner(ownerId: string): Promise<void>;
};

const TABLE = "pending_plan_recaps";

/** A write can land between a read and its write. Each pass reads again. */
const WRITE_ATTEMPTS = 3;

/** ownerId → completionId → draft */
const byOwner = new Map<string, Map<string, AccountPlanRecap>>();

export function __resetPendingPlanRecapStore(): void {
  byOwner.clear();
}

function ownerBucket(ownerId: string): Map<string, AccountPlanRecap> {
  let bucket = byOwner.get(ownerId);
  if (!bucket) {
    bucket = new Map();
    byOwner.set(ownerId, bucket);
  }
  return bucket;
}

type DraftRow = { draft: unknown; saved_at: string };

function rowWriteId(row: DraftRow): string | null {
  const writeId = (row.draft as { writeId?: unknown } | null)?.writeId;
  return typeof writeId === "string" ? writeId : null;
}

function draftFromRow(row: DraftRow): AccountPlanRecap | null {
  const draft = validatePendingPlanRecap(row.draft);
  return draft && { ...draft, revision: rowWriteId(row) ?? `saved:${row.saved_at}` };
}

/** What a write may do to the draft that is stored. An unreadable draft holds no words to protect. */
function writeOver(
  stored: AccountPlanRecap | null,
  recap: PendingPlanRecap,
  known: string[],
  writeId: string,
): "write" | "already-there" | "newer" {
  if (!stored) return "write";
  if (stored.revision === writeId) return "already-there";
  if (known.includes(stored.revision)) return "write";
  return recapWords(stored) === recapWords(recap) ? "already-there" : "newer";
}

function schemaMissFallback<T>(fallback: () => Promise<T>): Promise<T> {
  return onMissingDurableWrite({
    storeTag: "pendingPlanRecapStore",
    migrationHint: "0077_pending_plan_recaps",
    fallback,
  });
}

const memoryPendingPlanRecapStore: PendingPlanRecapStore = {
  async list(ownerId) {
    if (!ownerId) return [];
    return [...ownerBucket(ownerId).values()].sort((left, right) =>
      right.savedAt.localeCompare(left.savedAt),
    );
  },
  async getByCompletion(ownerId, completionId) {
    if (!ownerId || !completionId) return null;
    return ownerBucket(ownerId).get(completionId) ?? null;
  },
  async upsert(ownerId, recap, known = [], writeId = randomUUID()) {
    if (!ownerId) return null;
    const safe = validatePendingPlanRecap({
      ...recap,
      savedAt: new Date().toISOString(),
    });
    if (!safe) return null;
    const stored = ownerBucket(ownerId).get(safe.completionId) ?? null;
    const outcome = writeOver(stored, safe, known, writeId);
    if (outcome === "newer") return "newer";
    if (outcome === "already-there") return stored;
    const written = { ...safe, revision: writeId };
    ownerBucket(ownerId).set(safe.completionId, written);
    return written;
  },
  async remove(ownerId, completionId, known) {
    if (!ownerId || !completionId) return false;
    const stored = ownerBucket(ownerId).get(completionId);
    if (!stored || !known.includes(stored.revision)) return false;
    return ownerBucket(ownerId).delete(completionId);
  },
  async clearOwner(ownerId) {
    if (!ownerId) return;
    byOwner.delete(ownerId);
  },
};

type StoredDraft = { draft: AccountPlanRecap | null; savedAt: string; writeId: string | null };

async function readStoredDraft(ownerId: string, completionId: string) {
  const { data, error } = await requireSupabaseAdmin()
    .from(TABLE)
    .select("draft, saved_at")
    .eq("owner_id", ownerId)
    .eq("completion_id", completionId)
    .maybeSingle();
  if (error || !data) return { stored: null, error };
  const stored: StoredDraft = { draft: draftFromRow(data), savedAt: data.saved_at, writeId: rowWriteId(data) };
  return { stored, error: null };
}

/** Narrows a write to the exact row that was read. A row from before `writeId` has only its time. */
function onlyStoredDraft<Query extends { eq(column: string, value: string): Query; is(column: string, value: null): Query }>(
  query: Query,
  stored: StoredDraft,
): Query {
  const sameTime = query.eq("saved_at", stored.savedAt);
  return stored.writeId === null
    ? sameTime.is("draft->>writeId", null)
    : sameTime.eq("draft->>writeId", stored.writeId);
}

const supabasePendingPlanRecapStore: PendingPlanRecapStore = {
  async list(ownerId) {
    if (!ownerId) return [];
    const { data, error } = await requireSupabaseAdmin()
      .from(TABLE)
      .select("draft, saved_at")
      .eq("owner_id", ownerId)
      .order("saved_at", { ascending: false });
    if (error) {
      if (isMissingTableSchema(error, TABLE)) {
        return schemaMissFallback(() => memoryPendingPlanRecapStore.list(ownerId));
      }
      throw new Error(error.message);
    }
    return (data ?? [])
      .map((row) => draftFromRow(row))
      .filter((draft): draft is AccountPlanRecap => Boolean(draft));
  },

  async getByCompletion(ownerId, completionId) {
    if (!ownerId || !completionId) return null;
    const { data, error } = await requireSupabaseAdmin()
      .from(TABLE)
      .select("draft, saved_at")
      .eq("owner_id", ownerId)
      .eq("completion_id", completionId)
      .maybeSingle();
    if (error) {
      if (isMissingTableSchema(error, TABLE)) {
        return schemaMissFallback(() =>
          memoryPendingPlanRecapStore.getByCompletion(ownerId, completionId),
        );
      }
      throw new Error(error.message);
    }
    return data ? draftFromRow(data) : null;
  },

  async upsert(ownerId, recap, known = [], writeId = randomUUID()) {
    if (!ownerId) return null;
    const safe = validatePendingPlanRecap({
      ...recap,
      savedAt: new Date().toISOString(),
    });
    if (!safe) return null;
    const row = {
      owner_id: ownerId,
      completion_id: safe.completionId,
      plan_id: safe.planId,
      draft: { ...safe, writeId },
      saved_at: safe.savedAt,
    };
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
      const read = await readStoredDraft(ownerId, safe.completionId);
      if (read.error) {
        if (isMissingTableSchema(read.error, TABLE)) {
          return schemaMissFallback(() => memoryPendingPlanRecapStore.upsert(ownerId, safe, known, writeId));
        }
        throw new Error(read.error.message);
      }
      const outcome = writeOver(read.stored?.draft ?? null, safe, known, writeId);
      if (outcome === "newer") return "newer";
      if (outcome === "already-there") return read.stored?.draft ?? null;
      const table = requireSupabaseAdmin().from(TABLE);
      const written = read.stored
        ? await onlyStoredDraft(
            table.update(row).eq("owner_id", ownerId).eq("completion_id", safe.completionId),
            read.stored,
          ).select("draft, saved_at")
        : await table.upsert(row, { onConflict: "owner_id,completion_id", ignoreDuplicates: true }).select("draft, saved_at");
      if (written.error) throw new Error(written.error.message);
      if (written.data?.[0]) return draftFromRow(written.data[0]);
    }
    return null;
  },

  async remove(ownerId, completionId, known) {
    if (!ownerId || !completionId) return false;
    for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
      const read = await readStoredDraft(ownerId, completionId);
      if (read.error) {
        if (isMissingTableSchema(read.error, TABLE)) {
          return schemaMissFallback(() =>
            memoryPendingPlanRecapStore.remove(ownerId, completionId, known),
          );
        }
        throw new Error(read.error.message);
      }
      if (!read.stored?.draft || !known.includes(read.stored.draft.revision)) return false;
      const { error, count } = await onlyStoredDraft(
        requireSupabaseAdmin()
          .from(TABLE)
          .delete({ count: "exact" })
          .eq("owner_id", ownerId)
          .eq("completion_id", completionId),
        read.stored,
      );
      if (error) throw new Error(error.message);
      if ((count ?? 0) > 0) return true;
    }
    return false;
  },

  async clearOwner(ownerId) {
    if (!ownerId) return;
    const { error } = await requireSupabaseAdmin()
      .from(TABLE)
      .delete()
      .eq("owner_id", ownerId);
    if (error) {
      if (isMissingTableSchema(error, TABLE)) {
        await schemaMissFallback(() => memoryPendingPlanRecapStore.clearOwner(ownerId));
        return;
      }
      throw new Error(error.message);
    }
  },
};

export function pendingPlanRecapStore(): PendingPlanRecapStore {
  return selectStore(memoryPendingPlanRecapStore, supabasePendingPlanRecapStore);
}
