import "server-only";

import { randomUUID } from "node:crypto";

import type { PendingPlanRecap } from "@/lib/planRecap";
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
  list(ownerId: string): Promise<PendingPlanRecap[]>;
  getByCompletion(ownerId: string, completionId: string): Promise<PendingPlanRecap | null>;
  /** `known` names the words the writing device already had. Any others are newer and stay. */
  upsert(ownerId: string, recap: PendingPlanRecap, known?: string[]): Promise<PendingPlanRecap | "newer" | null>;
  /** Removes the draft only while it holds words named in `known`. */
  remove(ownerId: string, completionId: string, known: string[]): Promise<boolean>;
  clearOwner(ownerId: string): Promise<void>;
};

const TABLE = "pending_plan_recaps";

/** A write can land between a read and its write. Each pass reads again. */
const WRITE_ATTEMPTS = 3;

/** ownerId → completionId → draft */
const byOwner = new Map<string, Map<string, PendingPlanRecap>>();

export function __resetPendingPlanRecapStore(): void {
  byOwner.clear();
}

function ownerBucket(ownerId: string): Map<string, PendingPlanRecap> {
  let bucket = byOwner.get(ownerId);
  if (!bucket) {
    bucket = new Map();
    byOwner.set(ownerId, bucket);
  }
  return bucket;
}

function draftFromRow(row: Record<string, unknown>): PendingPlanRecap | null {
  return validatePendingPlanRecap(row.draft);
}

/** An unreadable draft holds no words to protect. */
function holdsNewerWords(draft: PendingPlanRecap | null, known: string[]): boolean {
  return draft !== null && !known.includes(recapWords(draft));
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
  async upsert(ownerId, recap, known) {
    if (!ownerId) return null;
    const safe = validatePendingPlanRecap({
      ...recap,
      savedAt: new Date().toISOString(),
    });
    if (!safe) return null;
    if (known && holdsNewerWords(ownerBucket(ownerId).get(safe.completionId) ?? null, known)) return "newer";
    ownerBucket(ownerId).set(safe.completionId, safe);
    return safe;
  },
  async remove(ownerId, completionId, known) {
    if (!ownerId || !completionId) return false;
    if (holdsNewerWords(ownerBucket(ownerId).get(completionId) ?? null, known)) return false;
    return ownerBucket(ownerId).delete(completionId);
  },
  async clearOwner(ownerId) {
    if (!ownerId) return;
    byOwner.delete(ownerId);
  },
};

type StoredDraft = { draft: PendingPlanRecap | null; savedAt: string; writeId: string | null };

async function readStoredDraft(ownerId: string, completionId: string) {
  const { data, error } = await requireSupabaseAdmin()
    .from(TABLE)
    .select("draft, saved_at")
    .eq("owner_id", ownerId)
    .eq("completion_id", completionId)
    .maybeSingle();
  if (error || !data) return { stored: null, error };
  const writeId = (data.draft as { writeId?: unknown } | null)?.writeId;
  const stored: StoredDraft = {
    draft: draftFromRow(data),
    savedAt: data.saved_at,
    writeId: typeof writeId === "string" ? writeId : null,
  };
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
      .select("draft")
      .eq("owner_id", ownerId)
      .order("saved_at", { ascending: false });
    if (error) {
      if (isMissingTableSchema(error, TABLE)) {
        return schemaMissFallback(() => memoryPendingPlanRecapStore.list(ownerId));
      }
      throw new Error(error.message);
    }
    return (data ?? [])
      .map((row) => draftFromRow(row as Record<string, unknown>))
      .filter((draft): draft is PendingPlanRecap => Boolean(draft));
  },

  async getByCompletion(ownerId, completionId) {
    if (!ownerId || !completionId) return null;
    const { data, error } = await requireSupabaseAdmin()
      .from(TABLE)
      .select("draft")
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
    return data ? draftFromRow(data as Record<string, unknown>) : null;
  },

  async upsert(ownerId, recap, known) {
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
      draft: { ...safe, writeId: randomUUID() },
      saved_at: safe.savedAt,
    };
    if (known) {
      for (let attempt = 0; attempt < WRITE_ATTEMPTS; attempt += 1) {
        const read = await readStoredDraft(ownerId, safe.completionId);
        if (read.error) {
          if (isMissingTableSchema(read.error, TABLE)) {
            return schemaMissFallback(() => memoryPendingPlanRecapStore.upsert(ownerId, safe, known));
          }
          throw new Error(read.error.message);
        }
        if (read.stored && holdsNewerWords(read.stored.draft, known)) return "newer";
        const table = requireSupabaseAdmin().from(TABLE);
        const written = read.stored
          ? await onlyStoredDraft(
              table.update(row).eq("owner_id", ownerId).eq("completion_id", safe.completionId),
              read.stored,
            ).select("draft")
          : await table.upsert(row, { onConflict: "owner_id,completion_id", ignoreDuplicates: true }).select("draft");
        if (written.error) throw new Error(written.error.message);
        if (written.data?.[0]) return draftFromRow(written.data[0]);
      }
      return null;
    }
    const { data, error } = await requireSupabaseAdmin()
      .from(TABLE)
      .upsert(row, { onConflict: "owner_id,completion_id" })
      .select("draft")
      .single();
    if (error) {
      if (isMissingTableSchema(error, TABLE)) {
        return schemaMissFallback(() => memoryPendingPlanRecapStore.upsert(ownerId, safe));
      }
      throw new Error(error.message);
    }
    return draftFromRow(data as Record<string, unknown>);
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
      if (!read.stored || holdsNewerWords(read.stored.draft, known)) return false;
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
