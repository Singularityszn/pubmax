// Venue operator claims store (Wayfinder 3.5) — the impure seam. ONE store
// interface, TWO implementations (process-memory + Supabase
// public.venue_operators), chosen at the single venueOperatorsStore() seam,
// exactly like visitReportsStore / areaDemandStore.
//
// Supabase when env keys exist, process-memory otherwise. Guarded operations
// use memory on local/preview schema misses. Production writes fail closed
// on missing-schema and hard write failures, so routes never report fake success.
//
// VenueOperatorStore.claim defines the claim and re-claim contract.

import "server-only";

import { randomUUID } from "crypto";

import {
  admin,
  createFailSoftGuard,
  isUniqueViolation,
  onMissingDurableWrite,
  rowUnderCurrentVenueId,
  selectStore,
  whereVenueIdIn,
} from "@/lib/storeBackend";
import { storedVenueIds } from "@/lib/venueAliases";
import {
  OPERATOR_DECISION_FROM,
  toOperatorClaimDTO,
  type OperatorClaim,
  type OperatorClaimDTO,
  type OperatorClaimFields,
  type OperatorDecision,
  type OperatorVerificationState,
} from "@/lib/venueOperators";

const TABLE = "venue_operators";

export type VenueOperatorStore = {
  /**
   * File (or refresh) a claim, upserting on (accountId, venueId). A re-claim for
   * the same pair updates the evidence, stamps `createdAt` and returns the state
   * to `pending`, except a verified claim, which is returned unchanged.
   * Returns the caller-safe DTO. THROWS on a hard storage failure (route → 503).
   */
  claim(fields: OperatorClaimFields, now?: number): Promise<OperatorClaimDTO>;
  /** The caller's claim for a venue, or null. Fail-soft (null on storage error). */
  getForAccountVenue(accountId: string, venueId: string): Promise<OperatorClaim | null>;
  /** Whether this account is a VERIFIED operator of this venue (the propose gate).
   *  Fail-soft: false on any storage error (no proposal slips through on a wobble). */
  isVerifiedOperator(accountId: string, venueId: string): Promise<boolean>;
  /** The accounts that `isVerifiedOperator` accepts for this venue (the table-request delivery's audience). Storage errors
   *  throw because an unavailable audience must not appear empty. */
  verifiedOperatorAccountIds(venueId: string): Promise<string[]>;
  /** Every claim this account holds, newest-first. THROWS on a storage failure, so a
   *  fault never reads as an account with no pub. */
  listForAccount(accountId: string): Promise<OperatorClaim[]>;
  /** Moderator review queue: claims in a state, newest-first. Fail-soft ([]). */
  listForReview(state: OperatorVerificationState): Promise<OperatorClaim[]>;
  /** Moderator decision on the evidence filed at `createdAt`: set the verification
   *  state + stamp the review. False = the claim is gone, holds newer evidence or
   *  left the states OPERATOR_DECISION_FROM allows. THROWS on a hard failure. */
  setState(
    id: string,
    state: OperatorDecision,
    createdAt: string,
    note?: string,
  ): Promise<boolean>;
};

function pairKey(accountId: string, venueId: string): string {
  return `${accountId}::${venueId}`;
}

// ── In-memory implementation ─────────────────────────────────────────────────
const byId = new Map<string, OperatorClaim>();
const idByPair = new Map<string, string>();

/** The claim this account holds on this venue under any id the venue was stored under. */
async function memoryClaimIdForPair(accountId: string, venueId: string): Promise<string | undefined> {
  return (await storedVenueIds(venueId))
    .map((storedId) => idByPair.get(pairKey(accountId, storedId)))
    .find((id) => id !== undefined);
}

async function memoryUpsert(fields: OperatorClaimFields, now: number): Promise<OperatorClaim> {
  const key = pairKey(fields.accountId, fields.venueId);
  const createdAt = new Date(now).toISOString();
  const existingId = await memoryClaimIdForPair(fields.accountId, fields.venueId);
  if (existingId) {
    const prev = byId.get(existingId)!;
    if (prev.verificationState === "verified") return prev;
    // Refresh the evidence and re-open for review; keep the id.
    const updated: OperatorClaim = {
      ...prev,
      createdAt,
      evidenceKind: fields.evidenceKind,
      evidenceNote: fields.evidenceNote,
      verificationState: "pending",
      reviewedAt: undefined,
      reviewerNote: undefined,
    };
    byId.set(existingId, updated);
    return updated;
  }
  const claim: OperatorClaim = {
    id: randomUUID(),
    accountId: fields.accountId,
    venueId: fields.venueId,
    verificationState: "pending",
    evidenceKind: fields.evidenceKind,
    evidenceNote: fields.evidenceNote,
    createdAt,
  };
  byId.set(claim.id, claim);
  idByPair.set(key, claim.id);
  return claim;
}

export const memoryVenueOperatorStore: VenueOperatorStore = {
  async claim(fields, now = Date.now()) {
    return toOperatorClaimDTO(await memoryUpsert(fields, now));
  },

  async getForAccountVenue(accountId, venueId) {
    const id = await memoryClaimIdForPair(accountId, venueId);
    return id ? byId.get(id) ?? null : null;
  },

  async isVerifiedOperator(accountId, venueId) {
    const id = await memoryClaimIdForPair(accountId, venueId);
    const claim = id ? byId.get(id) : undefined;
    return claim?.verificationState === "verified";
  },

  async verifiedOperatorAccountIds(venueId) {
    const accounts = new Set([...byId.values()].map((claim) => claim.accountId));
    const verified = await Promise.all([...accounts].map((account) => this.isVerifiedOperator(account, venueId)));
    return [...accounts].filter((_, index) => verified[index]);
  },

  async listForAccount(accountId) {
    return Array.from(byId.values())
      .filter((claim) => claim.accountId === accountId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async listForReview(state) {
    return Array.from(byId.values())
      .filter((c) => c.verificationState === state)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async setState(id, state, createdAt, note) {
    const hit = byId.get(id);
    if (hit?.createdAt !== createdAt || !OPERATOR_DECISION_FROM[state].includes(hit.verificationState)) return false;
    hit.verificationState = state;
    hit.reviewedAt = new Date().toISOString();
    if (note) hit.reviewerNote = note;
    return true;
  },
};

// ── Supabase implementation ──────────────────────────────────────────────────
const { guard, resetWarnings: resetSchemaMissWarnings } = createFailSoftGuard({
  tag: "venue-operators",
  tables: TABLE,
  migrationHint: "apply migration 0048",
});

function toRow(claim: OperatorClaim) {
  return {
    id: claim.id,
    account_id: claim.accountId,
    venue_id: claim.venueId,
    verification_state: claim.verificationState,
    evidence_kind: claim.evidenceKind,
    evidence_note: claim.evidenceNote,
    reviewed_at: claim.reviewedAt ?? null,
    reviewer_note: claim.reviewerNote ?? null,
    created_at: claim.createdAt,
  };
}

function fromRow(row: Record<string, unknown>): OperatorClaim {
  return {
    id: String(row.id),
    accountId: String(row.account_id),
    venueId: String(row.venue_id),
    verificationState: String(row.verification_state) as OperatorVerificationState,
    evidenceKind: String(row.evidence_kind) as OperatorClaim["evidenceKind"],
    evidenceNote: typeof row.evidence_note === "string" ? row.evidence_note : "",
    createdAt: String(row.created_at),
    reviewedAt: row.reviewed_at ? String(row.reviewed_at) : undefined,
    reviewerNote: row.reviewer_note ? String(row.reviewer_note) : undefined,
  };
}

async function selectByPair(accountId: string, venueId: string): Promise<OperatorClaim | null> {
  const venueIds = await storedVenueIds(venueId);
  const { data, error } = await whereVenueIdIn(
    admin().from(TABLE).select("*").eq("account_id", accountId),
    venueIds,
  );
  if (error) throw new Error(error.message);
  const row = rowUnderCurrentVenueId((data ?? []) as Record<string, unknown>[], venueIds);
  return row ? fromRow(row) : null;
}

async function reopenExisting(existing: OperatorClaim, fields: OperatorClaimFields, createdAt: string): Promise<OperatorClaimDTO> {
  const { data, error } = await admin()
    .from(TABLE)
    .update({
      created_at: createdAt,
      evidence_kind: fields.evidenceKind,
      evidence_note: fields.evidenceNote,
      verification_state: "pending",
      reviewed_at: null,
      reviewer_note: null,
    })
    .eq("id", existing.id)
    .in("verification_state", REOPENABLE_STATES)
    .select("id");
  if (error) throw new Error(error.message);
  if (!(data ?? []).length) {
    const current = await selectByPair(fields.accountId, fields.venueId);
    return toOperatorClaimDTO(current ?? existing);
  }
  return toOperatorClaimDTO({
    ...existing,
    createdAt,
    evidenceKind: fields.evidenceKind,
    evidenceNote: fields.evidenceNote,
    verificationState: "pending",
    reviewedAt: undefined,
    reviewerNote: undefined,
  });
}

const REOPENABLE_STATES: readonly OperatorVerificationState[] = ["pending", "rejected", "revoked"];

export const supabaseVenueOperatorStore: VenueOperatorStore = {
  async claim(fields, now = Date.now()) {
    const createdAt = new Date(now).toISOString();
    return guard<OperatorClaimDTO>({
      context: "claim",
      onSchemaMiss: () =>
        onMissingDurableWrite({
          storeTag: "venue-operators",
          migrationHint: "apply migration 0048",
          fallback: () => memoryVenueOperatorStore.claim(fields, now),
        }),
      // No onError: a hard write failure THROWS so the route answers 503.
      run: async () => {
        const existing = await selectByPair(fields.accountId, fields.venueId);
        if (existing) {
          return reopenExisting(existing, fields, createdAt);
        }
        const claim: OperatorClaim = {
          id: randomUUID(),
          accountId: fields.accountId,
          venueId: fields.venueId,
          verificationState: "pending",
          evidenceKind: fields.evidenceKind,
          evidenceNote: fields.evidenceNote,
          createdAt,
        };
        const { error } = await admin().from(TABLE).insert(toRow(claim));
        if (error) {
          if (isUniqueViolation(error)) {
            const raced = await selectByPair(fields.accountId, fields.venueId);
            if (raced) {
              return reopenExisting(raced, fields, createdAt);
            }
          }
          throw new Error(error.message);
        }
        return toOperatorClaimDTO(claim);
      },
    });
  },

  async getForAccountVenue(accountId, venueId) {
    return guard<OperatorClaim | null>({
      context: "getForAccountVenue",
      onSchemaMiss: () => memoryVenueOperatorStore.getForAccountVenue(accountId, venueId),
      message: "getForAccountVenue failed — returning null",
      onError: () => null,
      run: () => selectByPair(accountId, venueId),
    });
  },

  async isVerifiedOperator(accountId, venueId) {
    return guard<boolean>({
      context: "isVerifiedOperator",
      onSchemaMiss: () => memoryVenueOperatorStore.isVerifiedOperator(accountId, venueId),
      message: "isVerifiedOperator failed — denying (fail closed)",
      onError: () => false,
      run: async () => {
        const claim = await selectByPair(accountId, venueId);
        return claim?.verificationState === "verified";
      },
    });
  },

  async verifiedOperatorAccountIds(venueId) {
    const venueIds = await storedVenueIds(venueId);
    const { data, error } = await whereVenueIdIn(
      admin().from(TABLE).select("account_id").eq("verification_state", "verified"),
      venueIds,
    );
    if (error) throw new Error(error.message);
    const accounts = [...new Set(((data ?? []) as Record<string, unknown>[])
      .map((row) => (typeof row.account_id === "string" ? row.account_id : ""))
      .filter(Boolean))];
    if (venueIds.length === 1 || accounts.length === 0) return accounts;
    // A verified claim under a former id does not outlive a revoked one under the current id.
    const { data: claims, error: claimsError } = await whereVenueIdIn(
      admin().from(TABLE).select("account_id,venue_id,verification_state").in("account_id", accounts),
      venueIds,
    );
    if (claimsError) throw new Error(claimsError.message);
    const byAccount = Map.groupBy((claims ?? []) as Record<string, unknown>[], (row) => row.account_id);
    return accounts.filter((account) =>
      rowUnderCurrentVenueId(byAccount.get(account) ?? [], venueIds)?.verification_state === "verified");
  },

  async listForAccount(accountId) {
    return guard<OperatorClaim[]>({
      context: "listForAccount",
      onSchemaMiss: () => memoryVenueOperatorStore.listForAccount(accountId),
      run: async () => {
        const { data, error } = await admin()
          .from(TABLE)
          .select("*")
          .eq("account_id", accountId)
          .order("created_at", { ascending: false });
        if (error) throw new Error(error.message);
        return (data ?? []).map((row) => fromRow(row as Record<string, unknown>));
      },
    });
  },

  async listForReview(state) {
    return guard<OperatorClaim[]>({
      context: "listForReview",
      onSchemaMiss: () => memoryVenueOperatorStore.listForReview(state),
      message: "listForReview failed — returning empty queue",
      onError: () => [],
      run: async () => {
        const { data, error } = await admin()
          .from(TABLE)
          .select("*")
          .eq("verification_state", state)
          .order("created_at", { ascending: false });
        if (error) throw new Error(error.message);
        return (data ?? []).map((r) => fromRow(r as Record<string, unknown>));
      },
    });
  },

  async setState(id, state, createdAt, note) {
    return guard<boolean>({
      context: "setState",
      onSchemaMiss: () =>
        onMissingDurableWrite({
          storeTag: "venue-operators",
          migrationHint: "apply migration 0048",
          fallback: () => memoryVenueOperatorStore.setState(id, state, createdAt, note),
        }),
      run: async () => {
        const { data, error } = await admin()
          .from(TABLE)
          .update({
            verification_state: state,
            reviewed_at: new Date().toISOString(),
            ...(note ? { reviewer_note: note } : {}),
          })
          .eq("id", id)
          .eq("created_at", createdAt)
          .in("verification_state", OPERATOR_DECISION_FROM[state])
          .select("id");
        if (error) throw new Error(error.message);
        return (data ?? []).length > 0;
      },
    });
  },
};

/** The single backend selection point (mirrors the other stores). */
export function venueOperatorsStore(): VenueOperatorStore {
  return selectStore(memoryVenueOperatorStore, supabaseVenueOperatorStore);
}

/** Test-only: clear the in-memory state + warn dedupe between cases. */
export function __resetVenueOperators(): void {
  byId.clear();
  idByPair.clear();
  resetSchemaMissWarnings();
}
