// Operator facts store - dual backend (process-memory + Supabase
// public.operator_facts, migration 0217).
//
// Moderation coordinates these facts through operatorProposalsStore.decide.
// The decision contract is documented in
// docs/WRITE_SURFACE_CERTIFICATION.md#appapioperator-proposals--reviewed-operator-proposals-route-69.
// Browser permissions are documented in docs/security/PERMISSION_MATRIX.md.
//
// Operator-fact separation follows
// docs/rules/lib-venues-areas-listings-and-nights.md.
//
// Reads are fail-soft. A hard durable publish or withdraw failure throws to the caller.

import "server-only";

import { randomUUID } from "crypto";

import {
  isPublishedOperatorFact,
  operatorFactFromProposal,
  type OperatorFact,
  type OperatorFactKind,
} from "@/lib/operatorFacts";
import { OPENING_PREFIX } from "@/lib/pubOpenings";
import type { OperatorProposal } from "@/lib/operatorProposals";
import {
  admin,
  createDualBackendStore,
  createFailSoftGuard,
  whereVenueIdIn,
} from "@/lib/storeBackend";
import { storedVenueIds } from "@/lib/venueAliases";

const TABLE = "operator_facts";
const STORE_TAG = "operator-facts";

/** Bounded reads: never return more than this many rows for one query. */
const MAX_FACT_ROWS = 50;
type DayView = "openings" | "day";

const FACT_KINDS: readonly OperatorFactKind[] = ["correction", "event", "offer", "response"];
const NIGHT_KINDS: readonly OperatorFactKind[] = ["event", "offer"];

type OperatorFactsRead = { status: "ready" | "degraded"; facts: OperatorFact[] };

type PublishableProposal = Pick<OperatorProposal, "id" | "venueId" | "accountId" | "type" | "payload">;

export type OperatorFactsStore = {
  /** Publish the fact for an accepted proposal. Idempotent on the proposal id. THROWS on a hard failure. */
  publish(proposal: PublishableProposal, now?: number): OperatorFact | Promise<OperatorFact>;
  /** Take down the published fact for a proposal. False when none was published. THROWS on a hard failure. */
  withdraw(proposalId: string, now?: number): boolean | Promise<boolean>;
  /** Published facts stored under any of a venue's ids, newest first. Fail-soft (degraded, []). */
  listPublishedForVenue(venueId: string): Promise<OperatorFactsRead>;
  /**
   * Published events and offers dated for one London day, newest first. `kinds` and `venueIds` narrow
   * them before the row limit, so one kind or one busy day cannot crowd out a pub. Fail-soft (degraded, []).
   */
  listPublishedForDay(serviceDay: string, kinds?: readonly OperatorFactKind[], venueIds?: readonly string[], view?: DayView): Promise<OperatorFactsRead>;
};

function byNewest(left: OperatorFact, right: OperatorFact): number {
  return right.publishedAt.localeCompare(left.publishedAt);
}

// ── Memory ───────────────────────────────────────────────────────────────────
const byProposalId = new Map<string, OperatorFact>();

export const memoryOperatorFactsStore = {
  publish(proposal: PublishableProposal, now = Date.now()) {
    const existing = byProposalId.get(proposal.id);
    const fact = operatorFactFromProposal(proposal, {
      id: existing?.id ?? randomUUID(),
      publishedAt: new Date(now).toISOString(),
    });
    byProposalId.set(proposal.id, fact);
    return { ...fact };
  },

  withdraw(proposalId: string, now = Date.now()) {
    const hit = byProposalId.get(proposalId);
    if (!hit || !isPublishedOperatorFact(hit)) return false;
    hit.withdrawnAt = new Date(now).toISOString();
    return true;
  },

  async listPublishedForVenue(venueId: string) {
    const venueIds = await storedVenueIds(venueId);
    const facts = [...byProposalId.values()]
      .filter((fact) => venueIds.includes(fact.venueId) && isPublishedOperatorFact(fact))
      .sort(byNewest)
      .slice(0, MAX_FACT_ROWS)
      .map((fact) => ({ ...fact }));
    return { status: "ready", facts };
  },

  async listPublishedForDay(serviceDay: string, kinds = NIGHT_KINDS, venueIds?: readonly string[], view?: DayView) {
    const facts = [...byProposalId.values()]
      .filter(
        (fact) =>
          isPublishedOperatorFact(fact) &&
          fact.onDate === serviceDay &&
          kinds.includes(fact.kind) &&
          (!view || Boolean(fact.kind === "offer" && fact.body?.startsWith(OPENING_PREFIX)) === (view === "openings")) &&
          (!venueIds || venueIds.includes(fact.venueId)),
      )
      .sort(byNewest)
      .slice(0, MAX_FACT_ROWS)
      .map((fact) => ({ ...fact }));
    return { status: "ready", facts };
  },
} satisfies OperatorFactsStore;

// ── Supabase ─────────────────────────────────────────────────────────────────
const { guard } = createFailSoftGuard({ tag: STORE_TAG });

function readText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

function readKind(value: unknown): OperatorFactKind | null {
  return typeof value === "string" && (FACT_KINDS as readonly string[]).includes(value)
    ? (value as OperatorFactKind)
    : null;
}

export function operatorFactFromRow(row: Record<string, unknown>): OperatorFact | null {
  const id = readText(row.id);
  const proposalId = readText(row.proposal_id);
  const venueId = readText(row.venue_id);
  const accountId = readText(row.account_id);
  const publishedAt = readText(row.published_at);
  const kind = readKind(row.kind);
  if (!id || !proposalId || !venueId || !accountId || !publishedAt || !kind) return null;
  const onDate = readText(row.on_date);
  return {
    id,
    proposalId,
    venueId,
    accountId,
    kind,
    title: readText(row.title),
    body: readText(row.body),
    field: readText(row.field),
    when: readText(row.when_text),
    // PostgREST answers a date column as YYYY-MM-DD; anything longer is cut to the day.
    onDate: onDate ? onDate.slice(0, 10) : null,
    publishedAt,
    withdrawnAt: readText(row.withdrawn_at),
  };
}

/** The filter in each query is the rule; this is the same rule again, so a row a query let through by mistake still never reaches a reader. */
function publishedRows(data: unknown): OperatorFact[] {
  return (Array.isArray(data) ? data : [])
    .map((row) => operatorFactFromRow(row as Record<string, unknown>))
    .filter((fact): fact is OperatorFact => fact !== null && isPublishedOperatorFact(fact));
}

function toRow(fact: OperatorFact) {
  return {
    proposal_id: fact.proposalId,
    venue_id: fact.venueId,
    account_id: fact.accountId,
    kind: fact.kind,
    title: fact.title,
    body: fact.body,
    field: fact.field,
    when_text: fact.when,
    on_date: fact.onDate,
    published_at: fact.publishedAt,
    withdrawn_at: null,
  };
}

export const supabaseOperatorFactsStore: OperatorFactsStore = {
  async publish(proposal, now = Date.now()) {
    return guard({
      context: "publish",
      // Publish failures propagate to the caller.
      run: async () => {
        const fact = operatorFactFromProposal(proposal, {
          id: randomUUID(),
          publishedAt: new Date(now).toISOString(),
        });
        // The upsert omits the id column to preserve the existing row's id.
        const { data, error } = await admin()
          .from(TABLE)
          .upsert(toRow(fact), { onConflict: "proposal_id" })
          .select("*")
          .single();
        if (error) throw new Error(error.message);
        const stored = operatorFactFromRow(data as Record<string, unknown>);
        if (!stored) throw new Error("operator fact upsert returned an unreadable row");
        return stored;
      },
    });
  },

  async withdraw(proposalId, now = Date.now()) {
    return guard({
      context: "withdraw",
      run: async () => {
        const { data, error } = await admin()
          .from(TABLE)
          .update({ withdrawn_at: new Date(now).toISOString() })
          .eq("proposal_id", proposalId)
          .is("withdrawn_at", null)
          .select("id");
        if (error) throw new Error(error.message);
        return (Array.isArray(data) ? data : []).length > 0;
      },
    });
  },

  async listPublishedForVenue(venueId) {
    return guard<OperatorFactsRead>({
      context: "list-venue",
      onError: async () => ({ status: "degraded" as const, facts: [] }),
      message: "venue read failed",
      run: async () => {
        const { data, error } = await whereVenueIdIn(
          admin().from(TABLE).select("*"),
          await storedVenueIds(venueId),
        )
          .is("withdrawn_at", null)
          .order("published_at", { ascending: false })
          .limit(MAX_FACT_ROWS);
        if (error) throw new Error(error.message);
        return { status: "ready" as const, facts: publishedRows(data) };
      },
    });
  },

  async listPublishedForDay(serviceDay, kinds = NIGHT_KINDS, venueIds, view) {
    if (venueIds?.length === 0) return { status: "ready", facts: [] };
    return guard<OperatorFactsRead>({
      context: "list-day",
      onError: async () => ({ status: "degraded" as const, facts: [] }),
      message: "night read failed",
      run: async () => {
        const dated = admin().from(TABLE).select("*");
        if (view === "openings") dated.eq("kind", "offer").like("body", OPENING_PREFIX + "%");
        if (view === "day") dated.or(`kind.neq.offer,body.is.null,body.not.like.${OPENING_PREFIX}*`);
        const { data, error } = await (venueIds ? whereVenueIdIn(dated, venueIds) : dated)
          .eq("on_date", serviceDay)
          .in("kind", [...kinds])
          .is("withdrawn_at", null)
          .order("published_at", { ascending: false })
          .limit(MAX_FACT_ROWS);
        if (error) throw new Error(error.message);
        const facts = publishedRows(data).filter(
          (fact) => fact.onDate === serviceDay && kinds.includes(fact.kind),
        );
        return { status: "ready" as const, facts };
      },
    });
  },
};

export const operatorFactsStore = createDualBackendStore<OperatorFactsStore>(
  memoryOperatorFactsStore,
  supabaseOperatorFactsStore,
);

/** Test-only: clear the in-memory facts and the deduped warnings between cases. */
export function __resetOperatorFacts(): void {
  byProposalId.clear();
}
