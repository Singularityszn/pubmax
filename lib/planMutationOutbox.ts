// Client-only Night Crawl mutation outbox (WAYFINDER 4.4 / Lane B).
// Bounded localStorage queue that persists arrive/skip intent across reload and
// replays with the stored idempotency key. Server exact-once already exists;
// this catches the phone up when signal returns.
//
// Never stores raw member tokens - body uses PLAN_HTTP_ONLY_SESSION only.
// Never throws on storage failure (degrade like analytics outbox).

import { readActivePlan, setActivePlanStopIndex } from "@/lib/activePlan";
import { PLAN_HTTP_ONLY_SESSION, fetchPlanSeat } from "@/lib/planSessionCapability";
import type { NightCrawlActionType } from "@/lib/nightCrawl";
import { nightCrawlIdempotencyScope } from "@/lib/nightCrawl";
import type { PlanState, PlanStopDTO } from "@/lib/plan";
import { classifyActionOutcome, type NightCrawlOutcome } from "@/lib/nightCrawl";

export const PLAN_MUTATION_OUTBOX_KEY = "pubmaxx:plan-mutation-outbox:v1";
const PLAN_MUTATION_OUTBOX_EVENT = "pubmaxx:plan-mutation-outbox";
const MAX_ENTRIES = 50;
const RETRY_DELAY_MS = 10_000;

type PlanMutationOutboxStatus =
  | "pending"
  | "conflict"
  | "forbidden"
  | "rejected";

export type PlanMutationOutboxEntry = {
  version: 1;
  id: string;
  planId: string;
  scope: string;
  idempotencyKey: string;
  method: "POST";
  path: string;
  body: { type: NightCrawlActionType; stopPosition: number; memberToken: string; expectedRouteRevision?: number; venueId?: string };
  /** Cursor before the optimistic advance — needed to roll back after a failed replay. */
  previousCursor: number;
  /** Cursor after the optimistic advance. */
  optimisticCursor: number;
  venueName: string;
  fingerprint: string;
  createdAt: number;
  attempts: number;
  lastAttemptAt?: number;
  status: PlanMutationOutboxStatus;
  lastHttpStatus?: number;
  retryAt?: number;
  /** The replay was refused because the route changed after the tap. */
  routeChanged?: true;
};

export type PlanMutationFlushResult = {
  planId: string;
  entryId: string;
  outcome: NightCrawlOutcome | "conflict";
  /** A conflict because the route changed after the tap (PLAN_ROUTE_CHANGED). */
  routeChanged?: boolean;
  plan?: PlanState;
  type: NightCrawlActionType;
  stopPosition: number;
  previousCursor: number;
  optimisticCursor: number;
  venueName: string;
};

const inMemory = new Map<string, PlanMutationOutboxEntry>();
let flushPromise: Promise<PlanMutationFlushResult[]> | null = null;

let retryTimer: ReturnType<typeof setTimeout> | undefined;
let subscriberCount = 0;

function scheduleRetry(): void {
  clearTimeout(retryTimer);
  retryTimer = undefined;
  if (subscriberCount === 0) return;
  const deadlines = listPlanMutationOutbox()
    .filter((row) => row.status === "pending" && typeof row.retryAt === "number" && Number.isFinite(row.retryAt))
    .map((row) => row.retryAt!);
  if (deadlines.length === 0) return;
  const delay = Math.min(2_147_483_647, Math.max(0, Math.min(...deadlines) - Date.now()));
  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    if (Math.min(...deadlines) > Date.now()) scheduleRetry();
    else notify();
  }, delay);
}

function notify(): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new Event(PLAN_MUTATION_OUTBOX_EVENT));
  } catch {
    // Event unavailable - storage remains authoritative.
  }
}

function persist(): void {
  if (typeof window === "undefined") return;
  try {
    const rows = [...inMemory.values()]
      .sort((a, b) => a.createdAt - b.createdAt)
      .slice(-MAX_ENTRIES);
    window.localStorage.setItem(PLAN_MUTATION_OUTBOX_KEY, JSON.stringify(rows));
  } catch {
    // Keep in-memory mirror when storage is restricted.
  }
}

function hydrate(): void {
  if (typeof window === "undefined") return;
  if (inMemory.size > 0) return;
  try {
    const raw = window.localStorage.getItem(PLAN_MUTATION_OUTBOX_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return;
    for (const row of parsed) {
      if (!isEntry(row)) continue;
      inMemory.set(row.id, row);
    }
  } catch {
    inMemory.clear();
  }
}

function isEntry(value: unknown): value is PlanMutationOutboxEntry {
  if (!value || typeof value !== "object") return false;
  const row = value as PlanMutationOutboxEntry;
  if (
    !(
      row.version === 1 &&
      typeof row.id === "string" &&
      typeof row.planId === "string" &&
      typeof row.scope === "string" &&
      typeof row.idempotencyKey === "string" &&
      typeof row.path === "string" &&
      row.body?.memberToken === PLAN_HTTP_ONLY_SESSION &&
      (row.body.type === "arrived" || row.body.type === "skipped") &&
      typeof row.body.stopPosition === "number"
    )
  ) {
    return false;
  }
  // Older rows may omit cursor fields; derive a safe rollback from the stop.
  if (typeof row.previousCursor !== "number") {
    row.previousCursor = row.body.stopPosition;
  }
  if (typeof row.optimisticCursor !== "number") {
    row.optimisticCursor = row.body.stopPosition + 1;
  }
  if (typeof row.venueName !== "string") {
    row.venueName = "this stop";
  }
  return true;
}

function resultFromEntry(
  entry: PlanMutationOutboxEntry,
  outcome: PlanMutationFlushResult["outcome"],
  plan?: PlanState,
): PlanMutationFlushResult {
  return {
    planId: entry.planId,
    entryId: entry.id,
    outcome,
    plan,
    type: entry.body.type,
    stopPosition: entry.body.stopPosition,
    previousCursor: entry.previousCursor,
    optimisticCursor: entry.optimisticCursor,
    venueName: entry.venueName,
  };
}

export function listPlanMutationOutbox(planId?: string): PlanMutationOutboxEntry[] {
  hydrate();
  const rows = [...inMemory.values()].sort((a, b) => a.createdAt - b.createdAt);
  return planId ? rows.filter((row) => row.planId === planId) : rows;
}

export function hasPendingPlanMutation(planId: string, scope?: string): boolean {
  return listPlanMutationOutbox(planId).some(
    (row) => row.status === "pending" && (!scope || row.scope === scope),
  );
}

function removePlanMutationOutboxEntry(id: string): void {
  hydrate();
  if (!inMemory.delete(id)) return;
  persist();
  notify();
}

export function subscribePlanMutationOutbox(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  hydrate();
  const onStorage = (event: StorageEvent) => {
    if (event.key && event.key !== PLAN_MUTATION_OUTBOX_KEY) return;
    inMemory.clear();
    hydrate();
    scheduleRetry();
    listener();
  };
  subscriberCount++;
  scheduleRetry();
  const onLocal = () => listener();
  window.addEventListener("storage", onStorage);
  window.addEventListener(PLAN_MUTATION_OUTBOX_EVENT, onLocal);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(PLAN_MUTATION_OUTBOX_EVENT, onLocal);
    subscriberCount--;
    scheduleRetry();
  };
}

async function enqueuePlanMutation(input: {
  planId: string;
  scope: string;
  idempotencyKey: string;
  path: string;
  body: { type: NightCrawlActionType; stopPosition: number; expectedRouteRevision?: number; venueId?: string };
  previousCursor: number;
  optimisticCursor: number;
  venueName: string;
  fingerprint: string;
}): Promise<PlanMutationOutboxEntry> {
  hydrate();
  const existing = [...inMemory.values()].find(
    (row) => row.scope === input.scope && row.status === "pending",
  );
  if (existing && existing.fingerprint === input.fingerprint) {
    return existing;
  }
  const entry: PlanMutationOutboxEntry = {
    version: 1,
    id: input.scope,
    planId: input.planId,
    scope: input.scope,
    idempotencyKey: input.idempotencyKey,
    method: "POST",
    path: input.path,
    body: {
      type: input.body.type,
      stopPosition: input.body.stopPosition,
      memberToken: PLAN_HTTP_ONLY_SESSION,
      ...(input.body.expectedRouteRevision !== undefined ? { expectedRouteRevision: input.body.expectedRouteRevision } : {}),
      ...(input.body.venueId !== undefined ? { venueId: input.body.venueId } : {}),
    },
    previousCursor: input.previousCursor,
    optimisticCursor: input.optimisticCursor,
    venueName: input.venueName,
    fingerprint: input.fingerprint,
    createdAt: Date.now(),
    attempts: 0,
    status: "pending",
  };
  inMemory.set(entry.id, entry);
  // Bound the queue.
  if (inMemory.size > MAX_ENTRIES) {
    const ordered = [...inMemory.values()].sort((a, b) => a.createdAt - b.createdAt);
    for (const drop of ordered.slice(0, ordered.length - MAX_ENTRIES)) {
      inMemory.delete(drop.id);
    }
  }
  persist();
  notify();
  return entry;
}

export async function enqueueNightCrawlAction(input: {
  planId: string;
  type: NightCrawlActionType;
  stop: PlanStopDTO;
  expectedRouteRevision: number;
  idempotencyKey: string;
  fingerprint: string;
  previousCursor: number;
  optimisticCursor: number;
}): Promise<PlanMutationOutboxEntry> {
  const scope = nightCrawlIdempotencyScope(input.planId, input.type, input.stop.position);
  return enqueuePlanMutation({
    planId: input.planId,
    scope,
    idempotencyKey: input.idempotencyKey,
    path: `/api/plans/${input.planId}/actions`,
    body: { type: input.type, stopPosition: input.stop.position, expectedRouteRevision: input.expectedRouteRevision, venueId: input.stop.venueId },
    previousCursor: input.previousCursor,
    optimisticCursor: input.optimisticCursor,
    venueName: input.stop.venueName,
    fingerprint: input.fingerprint,
  });
}

function markEntry(
  entry: PlanMutationOutboxEntry,
  patch: Partial<PlanMutationOutboxEntry>,
): void {
  const next = { ...entry, ...patch };
  inMemory.set(next.id, next);
  persist();
  notify();
}

/**
 * Flush every pending outbox row. Concurrent callers share one in-flight run so
 * a second plan is not starved while the first flush is busy; results are
 * filtered to `planId` when requested.
 *
 * `notify()` during `markEntry` may re-enter flush while a run is in flight; the
 * shared promise keeps that to one POST per idempotency key. After a run, a
 * microtask follow-up flush runs only for pending rows enqueued during that run
 * (not rows left pending after offline/5xx in the opening snapshot).
 */
export function flushPlanMutationOutbox(options?: {
  planId?: string;
  signal?: AbortSignal;
}): Promise<PlanMutationFlushResult[]> {
  if (!flushPromise) {
    flushPromise = Promise.resolve().then(async (): Promise<PlanMutationFlushResult[]> => {
      let snapshotPendingIds = new Set<string>();
      try {
        hydrate();
        // Always drain the full queue so concurrent plan-scoped callers share work.
        const pending = listPlanMutationOutbox().filter((row) => row.status === "pending");
        snapshotPendingIds = new Set(pending.map((row) => row.id));
        const results: PlanMutationFlushResult[] = [];
        for (const entry of pending) {
          if (options?.signal?.aborted) break;
          if (entry.retryAt && entry.retryAt > Date.now()) continue;
          markEntry(entry, { attempts: entry.attempts + 1, lastAttemptAt: Date.now(), retryAt: undefined });
          try {
            const response = await fetchPlanSeat(entry.path, {
              method: "POST",
              headers: {
                "content-type": "application/json",
                "idempotency-key": entry.idempotencyKey,
              },
              body: JSON.stringify(entry.body),
              keepalive: true,
              signal: options?.signal,
            });
            const status = response.status;
            const body = (await response.json().catch(() => null)) as PlanState | null;
            if (status === 409) {
              const routeChanged = (body as { code?: unknown } | null)?.code === "PLAN_ROUTE_CHANGED";
              const refusal = routeChanged ? { routeChanged: true as const } : {};
              markEntry(entry, { status: "conflict", lastHttpStatus: status, ...refusal });
              results.push({ ...resultFromEntry(entry, "conflict"), ...refusal });
              continue;
            }
            const outcome = classifyActionOutcome(status);
            if (outcome === "confirmed") {
              removePlanMutationOutboxEntry(entry.id);
              results.push(
                resultFromEntry(
                  entry,
                  "confirmed",
                  body && Array.isArray(body.stops) ? body : undefined,
                ),
              );
              continue;
            }
            if (outcome === "forbidden") {
              markEntry(entry, { status: "forbidden", lastHttpStatus: status });
              results.push(resultFromEntry(entry, "forbidden"));
              continue;
            }
            if (outcome === "rejected") {
              markEntry(entry, { status: "rejected", lastHttpStatus: status });
              results.push(resultFromEntry(entry, "rejected"));
              continue;
            }
            const retryAfter = response.headers.get("Retry-After");
            const now = Date.now();
            const retryAt = retryAfter && /^\d+$/.test(retryAfter.trim())
              ? now + Number(retryAfter.trim()) * 1000
              : retryAfter ? Date.parse(retryAfter) : NaN;
            const fallbackRetryAt = status === 408 || status === 425 || status === 429 ? now + RETRY_DELAY_MS : undefined;
            markEntry(entry, { lastHttpStatus: status, retryAt: Number.isFinite(retryAt) && retryAt > now ? retryAt : fallbackRetryAt });
            results.push(resultFromEntry(entry, "offline"));
          } catch {
            results.push(resultFromEntry(entry, "offline"));
          }
        }
        return results;
      } finally {
        flushPromise = null;
        scheduleRetry();
        queueMicrotask(() => {
          const hasPendingNotInSnapshot = listPlanMutationOutbox().some(
            (row) => row.status === "pending" && !snapshotPendingIds.has(row.id),
          );
          if (hasPendingNotInSnapshot) {
            void flushPlanMutationOutbox();
          }
        });
      }
    });
  }
  return flushPromise.then((results) =>
    options?.planId ? results.filter((row) => row.planId === options.planId) : results,
  );
}

/**
 * Hand over this plan's refused replays and drop them from the outbox. A
 * refused row stays put until Night mode takes it, so a refusal the site-wide
 * host replayed on another page is still shown once when the drinker is back.
 */
export function takeRefusedPlanMutations(planId: string): PlanMutationFlushResult[] {
  const refused = listPlanMutationOutbox(planId).filter(
    (row): row is PlanMutationOutboxEntry & { status: "conflict" | "forbidden" | "rejected" } =>
      row.status === "conflict" || row.status === "forbidden" || row.status === "rejected",
  );
  if (refused.length === 0) return [];
  for (const row of refused) inMemory.delete(row.id);
  persist();
  notify();
  return refused.map((row) => ({
    ...resultFromEntry(row, row.status),
    ...(row.routeChanged ? { routeChanged: true } : {}),
  }));
}

/**
 * Roll back the active-plan cursor for every held mutation a replay refused.
 *
 * Failures unwind newest first, and each one only moves a cursor that still
 * sits where its own optimistic advance left it. A later stop that went
 * through or is still held is a floor no older refusal may cross, even on the
 * final stop where the advance clamps and leaves no trace in the cursor. That
 * includes a tap queued after this run took its snapshot, which is still
 * pending in the outbox but absent from the batch. So a
 * refused stop 0 cannot drag the cursor back past a stop 1 that went through,
 * two refusals in a row still land on the first one's starting point, and
 * running the same batch a second time (the site-wide host and the plan page
 * share one flush) is a no-op.
 */
export function applyActivePlanFlushRollbacks(results: readonly PlanMutationFlushResult[]): void {
  const batch = new Set(results.map((result) => result.entryId));
  const floored = new Set(
    listPlanMutationOutbox()
      .filter((row) => row.status === "pending" && !batch.has(row.id))
      .map((row) => row.planId),
  );
  for (const result of [...results].reverse()) {
    if (
      result.outcome !== "forbidden" &&
      result.outcome !== "rejected" &&
      result.outcome !== "conflict"
    ) {
      floored.add(result.planId);
      continue;
    }
    if (floored.has(result.planId)) continue;
    const active = readActivePlan();
    if (!active || active.id !== result.planId) continue;
    if (active.stopIndex !== result.optimisticCursor) continue;
    setActivePlanStopIndex(result.previousCursor);
  }
}

/** Test helper: replace in-memory + storage state. */
export function __resetPlanMutationOutboxForTests(): void {
  clearTimeout(retryTimer);
  retryTimer = undefined;
  inMemory.clear();
  flushPromise = null;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(PLAN_MUTATION_OUTBOX_KEY);
    } catch {
      // ignore
    }
  }
}
