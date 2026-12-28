import "server-only";

import { randomUUID } from "crypto";

import { admin, createFailSoftGuard, selectStore, whereVenueIdIn } from "@/lib/storeBackend";
import type { OperatorFact } from "@/lib/operatorFacts";
import { memoryOperatorFactsStore, operatorFactFromRow } from "@/lib/operatorFactsStore";
import { storedVenueIds } from "@/lib/venueAliases";
import {
  PUB_PUBLISHED_NOTE,
  toOperatorProposalDTO,
  type OperatorProposal,
  type OperatorProposalDTO,
  type OperatorProposalFields,
  type OperatorProposalPayload,
  type OperatorProposalStatus,
  type OperatorProposalType,
} from "@/lib/operatorProposals";

const TABLE = "operator_proposals";

/** Bounded reads: never return more than this many rows for one query. */
const MAX_PROPOSAL_ROWS = 500;

/** What a pub puts on: a quiz, a match or a deal. */
const NIGHT_TYPES: readonly OperatorProposalType[] = ["event", "offer"];

type OperatorProposalDecision =
  | { outcome: "missing" }
  | { outcome: "conflict" }
  | { outcome: "declined" }
  | { outcome: "accepted"; proposal: OperatorProposal; fact: OperatorFact };

export type OperatorProposalStore = {
  /** Persist a new pending proposal. Returns the DTO. THROWS on hard failure. */
  create(fields: OperatorProposalFields, now?: number): Promise<OperatorProposalDTO>;
  /** Moderator review queue: proposals in a status, newest-first. Fail-soft ([]). */
  listForReview(status: OperatorProposalStatus): Promise<OperatorProposal[]>;
  listPublishedDeals(serviceDay: string): Promise<OperatorProposal[]>;
  /** Accepted proposals for a venue (what a surface would fold into fact
   *  resolution). Throws if the full selection cannot be read. */
  listAcceptedForVenue(venueId: string, screeningsSince?: string): Promise<OperatorProposal[]>;
  /** One pub's newest corrections, whatever we said to them. THROWS on a failed read. */
  listCorrectionsForVenue(venueId: string): Promise<OperatorProposal[]>;
  /**
   * One pub's newest events and offers, whatever we said to them. THROWS on a failed read. With `whole` it also
   * THROWS when the pub holds more than the read returns, for a count that must not miss a row.
   */
  listNightsForVenue(venueId: string, whole?: boolean): Promise<OperatorProposal[]>;
  /** Every pub's accepted corrections, newest first. THROWS on a failed read. */
  listAcceptedCorrections(): Promise<OperatorProposal[]>;
  listScreenings(key: string): Promise<{ venueId: string; confirmedAt: string }[]>;
  /** One proposal, whatever we said to it. THROWS on a failed read. */
  find(id: string): Promise<OperatorProposal | null>;
  decide(id: string, status: "accepted" | "declined", note?: string): Promise<OperatorProposalDecision>;
};

// ── In-memory implementation ─────────────────────────────────────────────────
const byId = new Map<string, OperatorProposal>();

function insert(fields: OperatorProposalFields, now: number): OperatorProposal {
  const proposal: OperatorProposal = {
    id: randomUUID(),
    venueId: fields.venueId,
    accountId: fields.accountId,
    type: fields.type,
    payload: fields.payload,
    status: "pending",
    createdAt: new Date(now).toISOString(),
  };
  byId.set(proposal.id, proposal);
  return proposal;
}

export const memoryOperatorProposalStore: OperatorProposalStore = {
  async create(fields, now = Date.now()) {
    return toOperatorProposalDTO(insert(fields, now));
  },

  async listForReview(status) {
    return Array.from(byId.values())
      .filter((p) => p.status === status)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, MAX_PROPOSAL_ROWS);
  },

  async listPublishedDeals(serviceDay) {
    return Array.from(byId.values())
      .filter((p) => p.type === "offer" && p.status === "accepted"
        && p.reviewerNote === PUB_PUBLISHED_NOTE && (p.payload.onDate ?? "") >= serviceDay)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async listAcceptedForVenue(venueId, screeningsSince) {
    const venueIds = await storedVenueIds(venueId);
    const selected = Array.from(byId.values())
      .filter((p) => venueIds.includes(p.venueId) && p.status === "accepted"
        && (!screeningsSince || (p.type === "event" && p.payload.screening && (p.payload.onDate ?? "") >= screeningsSince)))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (selected.length > MAX_PROPOSAL_ROWS) throw new Error("Incomplete accepted proposals");
    return selected;
  },

  async listCorrectionsForVenue(venueId) {
    const venueIds = await storedVenueIds(venueId);
    return Array.from(byId.values())
      .filter((p) => venueIds.includes(p.venueId) && p.type === "correction")
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, MAX_PROPOSAL_ROWS);
  },

  async listNightsForVenue(venueId, whole = false) {
    const venueIds = await storedVenueIds(venueId);
    const nights = Array.from(byId.values())
      .filter((p) => venueIds.includes(p.venueId) && NIGHT_TYPES.includes(p.type))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (whole && nights.length > MAX_PROPOSAL_ROWS) throw new Error(`More than ${MAX_PROPOSAL_ROWS} rows`);
    return nights.slice(0, MAX_PROPOSAL_ROWS);
  },

  async listAcceptedCorrections() {
    return Array.from(byId.values())
      .filter((p) => p.type === "correction" && p.status === "accepted")
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },

  async listScreenings(key) {
    return Array.from(byId.values())
      .filter((p) => p.type === "event" && p.status === "accepted" && p.payload.screening === key)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((p) => ({ venueId: p.venueId, confirmedAt: p.createdAt }));
  },

  async find(id) {
    const hit = byId.get(id);
    return hit ? { ...hit } : null;
  },

  async decide(id, status, note) {
    const hit = byId.get(id);
    if (!hit) return { outcome: "missing" };
    if (!decidableFrom(status).includes(hit.status)) return { outcome: "conflict" };
    const now = Date.now();
    const fact = status === "accepted" ? memoryOperatorFactsStore.publish(hit, now) : null;
    if (status === "declined") memoryOperatorFactsStore.withdraw(id, now);
    hit.status = status;
    hit.reviewedAt = new Date(now).toISOString();
    if (note) hit.reviewerNote = note;
    return fact
      ? { outcome: "accepted", proposal: { ...hit }, fact }
      : { outcome: "declined" };
  },
};

/**
 * The states a decision may move from. Accept takes only a pending proposal, so
 * a stale tab cannot accept a declined one. Decline also takes an accepted one:
 * that is the moderator's undo, and a second decline changes nothing.
 */
function decidableFrom(status: "accepted" | "declined"): readonly OperatorProposalStatus[] {
  return status === "accepted" ? ["pending"] : ["pending", "accepted"];
}

// ── Supabase implementation ──────────────────────────────────────────────────
const { guard } = createFailSoftGuard({ tag: "operator-proposals" });

function toRow(p: OperatorProposal) {
  return {
    id: p.id,
    venue_id: p.venueId,
    account_id: p.accountId,
    type: p.type,
    payload: p.payload,
    status: p.status,
    reviewed_at: p.reviewedAt ?? null,
    reviewer_note: p.reviewerNote ?? null,
    created_at: p.createdAt,
  };
}

function fromRow(row: Record<string, unknown>): OperatorProposal {
  const rawPayload =
    row.payload && typeof row.payload === "object" ? (row.payload as OperatorProposalPayload) : {};
  return {
    id: String(row.id),
    venueId: String(row.venue_id),
    accountId: String(row.account_id),
    type: String(row.type) as OperatorProposalType,
    payload: {
      screening: typeof rawPayload.screening === "string" ? rawPayload.screening : undefined,
      title: typeof rawPayload.title === "string" ? rawPayload.title : undefined,
      body: typeof rawPayload.body === "string" ? rawPayload.body : undefined,
      field: typeof rawPayload.field === "string" ? rawPayload.field : undefined,
      startsAt: typeof rawPayload.startsAt === "string" ? rawPayload.startsAt : undefined,
      onDate: typeof rawPayload.onDate === "string" ? rawPayload.onDate : undefined,
    },
    status: String(row.status) as OperatorProposalStatus,
    createdAt: String(row.created_at),
    reviewedAt: row.reviewed_at ? String(row.reviewed_at) : undefined,
    reviewerNote: row.reviewer_note ? String(row.reviewer_note) : undefined,
  };
}

export const supabaseOperatorProposalStore: OperatorProposalStore = {
  async create(fields, now = Date.now()) {
    const proposal: OperatorProposal = {
      id: randomUUID(),
      venueId: fields.venueId,
      accountId: fields.accountId,
      type: fields.type,
      payload: fields.payload,
      status: "pending",
      createdAt: new Date(now).toISOString(),
    };
    return guard<OperatorProposalDTO>({
      context: "create",
      // No onError: a hard write failure THROWS so the route answers 503.
      run: async () => {
        const { error } = await admin().from(TABLE).insert(toRow(proposal));
        if (error) throw new Error(error.message);
        return toOperatorProposalDTO(proposal);
      },
    });
  },

  async listForReview(status) {
    return guard<OperatorProposal[]>({
      context: "listForReview",
      message: "listForReview failed — returning empty queue",
      onError: () => [],
      run: async () => {
        const { data, error } = await admin()
          .from(TABLE)
          .select("*")
          .eq("status", status)
          .order("created_at", { ascending: false })
          .limit(MAX_PROPOSAL_ROWS);
        if (error) throw new Error(error.message);
        return (data ?? []).map((r) => fromRow(r as Record<string, unknown>));
      },
    });
  },

  async listAcceptedForVenue(venueId, screeningsSince) {
    return guard<OperatorProposal[]>({
      context: "listAcceptedForVenue",
      run: async () => {
        const query = whereVenueIdIn(admin().from(TABLE).select("*"), await storedVenueIds(venueId))
          .eq("status", "accepted");
        if (screeningsSince) query.eq("type", "event").not("payload->>screening", "is", null)
          .gte("payload->>onDate", screeningsSince);
        const { data, error } = await query.order("created_at", { ascending: false }).limit(MAX_PROPOSAL_ROWS + 1);
        if (error) throw new Error(error.message);
        if (!data || data.length > MAX_PROPOSAL_ROWS) throw new Error("Incomplete accepted proposals");
        return (data ?? []).map((r) => fromRow(r as Record<string, unknown>));
      },
    });
  },

  async listCorrectionsForVenue(venueId) {
    return guard<OperatorProposal[]>({
      context: "listCorrectionsForVenue",
      run: async () => {
        const { data, error } = await whereVenueIdIn(
          admin().from(TABLE).select("*"),
          await storedVenueIds(venueId),
        )
          .eq("type", "correction")
          .order("created_at", { ascending: false })
          .limit(MAX_PROPOSAL_ROWS);
        if (error) throw new Error(error.message);
        return (data ?? []).map((r) => fromRow(r as Record<string, unknown>));
      },
    });
  },

  async listNightsForVenue(venueId, whole = false) {
    return guard<OperatorProposal[]>({
      context: "listNightsForVenue",
      run: async () => {
        const { data, error } = await whereVenueIdIn(
          admin().from(TABLE).select("*"),
          await storedVenueIds(venueId),
        )
          .in("type", [...NIGHT_TYPES])
          .order("created_at", { ascending: false })
          .limit(MAX_PROPOSAL_ROWS + (whole ? 1 : 0));
        if (error) throw new Error(error.message);
        if (whole && data.length > MAX_PROPOSAL_ROWS) throw new Error(`More than ${MAX_PROPOSAL_ROWS} rows`);
        return (data ?? []).map((r) => fromRow(r as Record<string, unknown>));
      },
    });
  },

  async listPublishedDeals(serviceDay) {
    const deals: OperatorProposal[] = [];
    for (let offset = 0; ; offset += MAX_PROPOSAL_ROWS) {
      const { data, error } = await admin().from(TABLE).select("*")
        .eq("type", "offer").eq("status", "accepted").eq("reviewer_note", PUB_PUBLISHED_NOTE)
        .gte("payload->>onDate", serviceDay)
        .order("created_at", { ascending: false }).order("id", { ascending: true })
        .range(offset, offset + MAX_PROPOSAL_ROWS - 1);
      if (error) throw new Error(error.message);
      const page = data ?? [];
      deals.push(...page.map((row) => fromRow(row as Record<string, unknown>)));
      if (page.length < MAX_PROPOSAL_ROWS) return deals;
    }
  },

  async listAcceptedCorrections() {
    const corrections: OperatorProposal[] = [];
    for (let offset = 0; ; offset += MAX_PROPOSAL_ROWS) {
      const { data, error } = await admin().from(TABLE).select("*")
        .eq("type", "correction").eq("status", "accepted")
        .order("created_at", { ascending: false }).order("id", { ascending: true })
        .range(offset, offset + MAX_PROPOSAL_ROWS - 1);
      if (error) throw new Error(error.message);
      const page = data ?? [];
      corrections.push(...page.map((row) => fromRow(row as Record<string, unknown>)));
      if (page.length < MAX_PROPOSAL_ROWS) return corrections;
    }
  },

  async listScreenings(key) {
    const screenings: { venueId: string; confirmedAt: string }[] = [];
    for (let offset = 0; ; offset += MAX_PROPOSAL_ROWS) {
      const { data, error } = await admin().from(TABLE).select("venue_id,created_at")
        .eq("type", "event").eq("status", "accepted").eq("payload->>screening", key)
        .order("created_at", { ascending: false }).order("id", { ascending: true })
        .range(offset, offset + MAX_PROPOSAL_ROWS - 1);
      if (error) throw new Error("Could not check pub confirmations");
      const page = data ?? [];
      screenings.push(...page.map((row) => ({ venueId: row.venue_id, confirmedAt: row.created_at })));
      if (page.length < MAX_PROPOSAL_ROWS) return screenings;
    }
  },

  async find(id) {
    const { data, error } = await admin().from(TABLE).select("*").eq("id", id).maybeSingle();
    if (error) throw new Error(error.message);
    return data ? fromRow(data as Record<string, unknown>) : null;
  },

  async decide(id, status, note) {
    const { data, error } = await admin().rpc("decide_operator_proposal", {
      p_id: id,
      p_status: status,
      p_note: note || null,
    });
    if (error) throw new Error(error.message);
    if (data?.outcome === "missing" || data?.outcome === "conflict" || data?.outcome === "declined") {
      return { outcome: data.outcome };
    }
    if (data?.outcome === "accepted" && data.proposal && data.fact) {
      const fact = operatorFactFromRow(data.fact);
      if (fact) return { outcome: "accepted", proposal: fromRow(data.proposal), fact };
    }
    throw new Error("operator proposal decision returned an unreadable result");
  },
};

/** The single backend selection point (mirrors the other stores). */
export function operatorProposalsStore(): OperatorProposalStore {
  return selectStore(memoryOperatorProposalStore, supabaseOperatorProposalStore);
}

/** Test-only: clear the in-memory state between cases. */
export function __resetOperatorProposals(): void {
  byId.clear();
}
