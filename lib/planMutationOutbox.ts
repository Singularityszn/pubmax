// Client-only Night Crawl mutation outbox (WAYFINDER 4.4 / Lane B).
// Bounded localStorage queue that persists arrive/skip intent across reload and
// replays with the stored idempotency key. Server exact-once already exists;
// this catches the phone up when signal returns.
//
// Never stores raw member tokens - body uses PLAN_HTTP_ONLY_SESSION only.
// Never throws on storage failure (degrade like analytics outbox).

import { endActivePlanUndo, leaveActivePlanEnding, readActivePlan, setActivePlanCheckedInAt, setActivePlanStopIndex } from "@/lib/activePlan";
import { PLAN_HTTP_ONLY_SESSION, fetchPlanSeat } from "@/lib/planSessionCapability";
import { providerOwnsSession, readProviderAnsweredAccountSignal, readProviderAuthState, subscribeProviderIdentityRevision } from "@/lib/authProviderRevision";
import { deviceAccountOwner, subscribeDeviceIdentity } from "@/lib/deviceAccountIdentity";
import { heldSessionAccount, planCopyOwner } from "@/lib/planCopyOwner";
import {
  PLAN_MUTATION_OUTBOX_EVENT, PLAN_MUTATION_OUTBOX_KEY, lostCheckIn, readHeldCheckIns, samePub, sameTap, writeHeldCheckIns, type PlanMutationOutboxEntry,
} from "@/lib/planHeldCheckIns";
import { safeLocalStorage } from "@/lib/safeStorage";
import type { NightCrawlActionType } from "@/lib/nightCrawl";
import { nightCrawlIdempotencyScope } from "@/lib/nightCrawl";
import type { PlanState, PlanStopDTO } from "@/lib/plan";
import { classifyActionOutcome, type NightCrawlOutcome } from "@/lib/nightCrawl";

const MAX_ENTRIES = 50;
const RETRY_DELAY_MS = 10_000;
/** A pub's Wi-Fi can take a request and never answer. After this the person can try again. */
const ANSWER_LIMIT_MS = 15_000;
/** How long a tap on the Night card can be undone before it is sent. The server keeps every check-in it gets. */
const ARRIVAL_UNDO_MS = 10_000;

export type PlanMutationFlushResult = {
  planId: string;
  entryId: string;
  outcome: NightCrawlOutcome | "conflict" | "lost";
  /** A conflict because the route changed after the tap (PLAN_ROUTE_CHANGED). */
  routeChanged?: boolean;
  plan?: PlanState;
  type: NightCrawlActionType;
  stopPosition: number;
  previousCursor: number;
  optimisticCursor: number;
  venueName: string;
  /** Made on the Night card, which shows the ending itself. */
  undoable?: true;
};

/** A row that only this page holds: storage took none, or the page could not name the account at the tap. */
type UnsavedRow = {
  row: PlanMutationOutboxEntry;
  /** The page's session had its answer at the tap. */
  answered: boolean;
  /** The account of the session that the device held at the tap, unless the page's answer named another one. */
  expected: string | null;
  /** Aborts when an answered account changes. A first answer does not abort it. */
  account: AbortSignal;
};
let unsaved: UnsavedRow[] = [];
let flushPromise: Promise<PlanMutationFlushResult[]> | null = null;
/** The plans whose ending this page is saving. */
const endingPlans = new Set<string>();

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
  window.dispatchEvent(new Event(PLAN_MUTATION_OUTBOX_EVENT));
}

function holdInPage(row: PlanMutationOutboxEntry): UnsavedRow {
  const answered = readProviderAuthState("supabase") === "authenticated";
  const session = heldSessionAccount();
  const expected = answered && !providerOwnsSession("supabase", session) ? null : session;
  return { row, answered, expected, account: readProviderAnsweredAccountSignal() };
}

/** A row without an owner gets one when the page can name the account, and only when that is the person of the tap. */
function settleOwner({ row, answered, expected, account }: UnsavedRow): PlanMutationOutboxEntry[] {
  if (row.owner !== undefined) return [row];
  if (account.aborted) return [];
  const owner = planCopyOwner();
  if (owner === undefined) return [row];
  const samePerson = owner === expected || (answered && readProviderAuthState("supabase") === "authenticated");
  if (owner !== null && samePerson) return [{ ...row, owner }];
  // Another account reads nothing about it. A guest may be the same person.
  return owner === null || expected === null ? [lostCheckIn(row, owner)] : [];
}

function readAll(): PlanMutationOutboxEntry[] {
  const here = unsaved.flatMap(settleOwner);
  const stored = readHeldCheckIns(safeLocalStorage()).filter((row) => !here.some((held) => held.id === row.id));
  return [...stored, ...here].sort((a, b) => a.createdAt - b.createdAt);
}

/** Storage is the authority, so what sign-out or another tab took away is not written back. */
function writeAll(rows: PlanMutationOutboxEntry[]): void {
  const kept = rows.sort((a, b) => a.createdAt - b.createdAt).slice(-MAX_ENTRIES);
  const written = writeHeldCheckIns(safeLocalStorage(), kept.filter((row) => row.owner !== undefined));
  unsaved = kept.filter((row) => !written || row.owner === undefined)
    .map((row) => ({ ...(unsaved.find((held) => held.row.id === row.id) ?? holdInPage(row)), row }));
  notify();
}

/** Only the person who made a tap may see it. */
function isMine(row: PlanMutationOutboxEntry): boolean {
  return row.owner === planCopyOwner();
}

/**
 * Only that person may send it. A browser that stores nothing never names an owner. There, a row leaves only from
 * a page that knew its account at the tap and still has it.
 */
function maySend(row: PlanMutationOutboxEntry): boolean {
  if (row.owner !== undefined) return isMine(row);
  if (deviceAccountOwner(safeLocalStorage()) !== null) return false;
  return unsaved.some((held) => held.row.id === row.id && held.answered && !held.account.aborted);
}

export function resultFromEntry(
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
    ...(entry.undoable ? { undoable: true as const } : {}),
  };
}

export function listPlanMutationOutbox(planId?: string): PlanMutationOutboxEntry[] {
  return readAll().filter((row) => isMine(row) && (!planId || row.planId === planId));
}

export function hasPendingPlanMutation(planId: string, entryId?: string): boolean {
  return listPlanMutationOutbox(planId).some(
    (row) => row.status === "pending" && (!entryId || row.id === entryId),
  );
}

function removePlanMutationOutboxEntry(id: string): void {
  const rows = readAll();
  const kept = rows.filter((row) => row.id !== id);
  if (kept.length < rows.length) writeAll(kept);
}

export function subscribePlanMutationOutbox(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key && event.key !== PLAN_MUTATION_OUTBOX_KEY) return;
    scheduleRetry();
    listener();
  };
  subscriberCount++;
  scheduleRetry();
  const onLocal = () => listener();
  window.addEventListener("storage", onStorage);
  window.addEventListener(PLAN_MUTATION_OUTBOX_EVENT, onLocal);
  // A tap waits until this page knows who is here.
  const stops = [subscribeDeviceIdentity(onLocal), subscribeProviderIdentityRevision(onLocal)];
  return () => {
    for (const stop of stops) stop();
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
  undoable?: boolean;
}): Promise<PlanMutationOutboxEntry> {
  const entry: PlanMutationOutboxEntry = {
    version: 1,
    owner: planCopyOwner(),
    // An answer finds its row by this id, so a late one never reaches the tap that took the row's place.
    id: `${input.scope}:${input.idempotencyKey}`,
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
    ...(input.undoable ? { undoable: true as const } : {}),
    ...(endingPlans.has(input.planId) ? { kept: true as const } : input.undoable ? { retryAt: Date.now() + ARRIVAL_UNDO_MS } : {}),
  };
  const existing = listPlanMutationOutbox().find((row) => sameTap(row, entry) && row.status === "pending");
  // The night ends with a kept tap, so a new one does not take its place, also when the route moved meanwhile.
  if (existing && (existing.kept || existing.fingerprint === entry.fingerprint)) return existing;
  const others = readAll().filter((row) => !sameTap(row, entry));
  // A new tap at the same pub is this person's, whoever made the one before it.
  unsaved = unsaved.filter((held) => !sameTap(held.row, entry));
  // The next tap ends the wait of the arrival before it, so the two leave in order.
  writeAll([...others.map((row) => row.planId === entry.planId ? released(row) : row), entry]);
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
  /** Hold the tap for a moment first, so the person can undo it. */
  undoable?: boolean;
}): Promise<PlanMutationOutboxEntry> {
  if (input.type === "arrived") leaveActivePlanEnding(input.planId, input.stop.venueId);
  return enqueuePlanMutation({
    planId: input.planId,
    scope: nightCrawlIdempotencyScope(input.planId, input.type, input.stop.position),
    idempotencyKey: input.idempotencyKey,
    path: `/api/plans/${input.planId}/actions`,
    body: { type: input.type, stopPosition: input.stop.position, expectedRouteRevision: input.expectedRouteRevision, venueId: input.stop.venueId },
    previousCursor: input.previousCursor,
    optimisticCursor: input.optimisticCursor,
    venueName: input.stop.venueName,
    fingerprint: input.fingerprint,
    undoable: input.undoable,
  });
}

export function canUndoArrival(row: PlanMutationOutboxEntry): boolean {
  return row.undoable === true && !row.kept && row.status === "pending" && row.attempts === 0;
}

/** Take back an arrival that has not been sent. Null when it has, because the server keeps it. */
export function undoHeldArrival(planId: string, entryId: string): PlanMutationOutboxEntry | null {
  const row = listPlanMutationOutbox(planId).find((held) => held.id === entryId);
  if (!row || !canUndoArrival(row)) return null;
  removePlanMutationOutboxEntry(entryId);
  return row;
}

function released(row: PlanMutationOutboxEntry): PlanMutationOutboxEntry {
  return isMine(row) && canUndoArrival(row) ? { ...row, retryAt: undefined } : row;
}

/** Stop waiting for an Undo: signal is back or the page is going away, and the arrival is real until someone takes it back. */
export function releaseUndoableArrivals(): void {
  const rows = readAll();
  if (!rows.some((row) => isMine(row) && canUndoArrival(row) && row.retryAt)) return;
  writeAll(rows.map(released));
}

/**
 * The night ends from here, so the chance to undo ends too. Stored, so a reload or another tab cannot bring it back.
 * A tap made before the returned function is called is kept as well.
 */
export function keepArrivals(planId: string): () => void {
  endingPlans.add(planId);
  endActivePlanUndo(planId);
  const rows = readAll();
  const ends = (row: PlanMutationOutboxEntry) => row.planId === planId && isMine(row) && canUndoArrival(row);
  if (rows.some(ends)) writeAll(rows.map((row) => ends(row) ? { ...released(row), kept: true as const } : row));
  return () => { endingPlans.delete(planId); };
}

/**
 * Null until the server has every check-in and skip that this device held for the Plan. Then the server's newest
 * Plan, when one of them brought it. An empty flush proves nothing: another send can hold the row.
 */
export async function sendHeldTaps(planId: string): Promise<{ plan: PlanState | null } | null> {
  releaseUndoableArrivals();
  let plan: PlanState | null = null;
  // The first run can be one that started before the release.
  for (let run = 0; run < 2; run++) {
    const results = await flushPlanMutationOutbox({ planId });
    if (planCopyOwner() === undefined || results.some((result) => result.outcome !== "confirmed")) return null;
    plan = results.findLast((result) => result.plan)?.plan ?? plan;
    if (!hasPendingPlanMutation(planId)) return { plan };
  }
  return null;
}

function isDue(row: PlanMutationOutboxEntry): boolean {
  return !row.retryAt || row.retryAt <= Date.now();
}

class NoAnswerError extends Error {}

/** The limit covers the headers and the body, because either one can stop on the way. */
export async function answerInTime(path: string, init: RequestInit, outer?: AbortSignal, options?: Parameters<typeof fetchPlanSeat>[2]): Promise<{ response: Response; body: unknown }> {
  const controller = new AbortController();
  const stop = () => controller.abort();
  if (outer?.aborted) stop();
  outer?.addEventListener("abort", stop, { once: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new NoAnswerError());
      stop();
    }, ANSWER_LIMIT_MS);
  });
  const answer = async () => {
    const response = await fetchPlanSeat(path, { ...init, signal: controller.signal }, options);
    return { response, body: await response.json().catch(() => null) as unknown };
  };
  try {
    return await Promise.race([answer(), limit]);
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener("abort", stop);
  }
}

function sendTap(row: PlanMutationOutboxEntry, signal?: AbortSignal) {
  return answerInTime(row.path, {
    method: "POST",
    headers: { "content-type": "application/json", "idempotency-key": row.idempotencyKey },
    // How long the tap waited here. The server dates the action by it, so a tap before midnight keeps its day.
    body: JSON.stringify({ ...row.body, tapAgeMs: Date.now() - row.createdAt }),
    keepalive: true,
  }, signal, { beforeSend: () => { if (!maySend(row)) throw new Error("The person who made this tap has left."); } });
}

function isRouteChange(answer: { response: Response; body: unknown }): boolean {
  return answer.response.status === 409 && (answer.body as { code?: unknown } | null)?.code === "PLAN_ROUTE_CHANGED";
}

/**
 * The route changed, and a tap is about a pub, not about the route. Every waiting tap whose pub is still in the plan
 * moves to the new route and keeps its key and its time. Returns the row to send again, "refused" when the plan has no
 * new place for it, or null when nobody can say yet.
 */
async function followRoute(row: PlanMutationOutboxEntry, signal?: AbortSignal): Promise<PlanMutationOutboxEntry | "refused" | null> {
  const { response, body } = await answerInTime(`/api/plans/${row.planId}`, { cache: "no-store" }, signal);
  const plan = body as Partial<PlanState> | null;
  const revision = Number(plan?.plan?.routeRevision ?? 1);
  if (!response.ok || plan?.plan?.id !== row.planId || !Array.isArray(plan.stops) || !maySend(row)) return null;
  const moved = (held: PlanMutationOutboxEntry): PlanMutationOutboxEntry => {
    const stop = plan.stops!.find((candidate) => candidate.venueId === held.body.venueId);
    return stop && held.planId === row.planId && held.status === "pending" && isMine(held) ? {
      ...held,
      body: { ...held.body, stopPosition: stop.position, expectedRouteRevision: revision },
    } : held;
  };
  const next = moved(row);
  if (next === row || (next.body.stopPosition === row.body.stopPosition && revision === row.body.expectedRouteRevision)) return "refused";
  writeAll(readAll().map(moved));
  return next;
}

/** Null when the tap waits for the next try: nobody can read the new route yet, or it changed again. */
async function sendOnRoute(row: PlanMutationOutboxEntry, signal?: AbortSignal) {
  const answer = await sendTap(row, signal);
  // A new tap at the same pub can have taken the row's place meanwhile.
  if (!isRouteChange(answer) || !row.body.venueId || !listPlanMutationOutbox().some((held) => held.id === row.id)) return answer;
  const moved = await followRoute(row, signal);
  if (!moved || moved === "refused") return moved && answer;
  const second = await sendTap(moved, signal);
  return isRouteChange(second) ? null : second;
}

function markEntry(
  entry: PlanMutationOutboxEntry,
  patch: Partial<PlanMutationOutboxEntry>,
): void {
  // Sign-out, or a seat that is gone, may have taken the row while it was on its way. It does not come back.
  writeAll(readAll().map((row) => row.id === entry.id ? { ...row, ...patch } : row));
}

/**
 * Flush every pending outbox row. Concurrent callers share one in-flight run so
 * a second plan is not starved while the first flush is busy; results are
 * filtered to `planId` when requested.
 *
 * `notify()` during `markEntry` may re-enter flush while a run is in flight; the
 * shared promise keeps that to one POST per idempotency key. After a run, a
 * microtask follow-up flush runs only for rows that became due during that run
 * (not rows that the run tried and left pending after offline/5xx).
 */
export function flushPlanMutationOutbox(options?: {
  planId?: string;
  signal?: AbortSignal;
}): Promise<PlanMutationFlushResult[]> {
  if (!flushPromise) {
    flushPromise = Promise.resolve().then(async (): Promise<PlanMutationFlushResult[]> => {
      const tried = new Set<string>();
      try {
        // Always drain the full queue so concurrent plan-scoped callers share work.
        const pending = listPlanMutationOutbox().filter((row) => row.status === "pending");
        const results: PlanMutationFlushResult[] = [];
        for (const entry of pending) {
          if (options?.signal?.aborted) break;
          const held = listPlanMutationOutbox();
          const row = held.find((other) => other.id === entry.id);
          if (!row || !maySend(row) || !isDue(row)) continue;
          tried.add(row.id);
          // Two answers about one pub reach the server in the order of the taps.
          if (held.slice(0, held.indexOf(row)).some((other) => other.status === "pending" && samePub(other, row))) continue;
          markEntry(entry, { attempts: entry.attempts + 1, lastAttemptAt: Date.now(), retryAt: undefined });
          try {
            // The row, not the snapshot: a tap before it in this run can have moved it to a new route.
            const answer = await sendOnRoute(row, options?.signal);
            if (!maySend(entry)) continue;
            if (!answer) {
              results.push(resultFromEntry(entry, "offline"));
              continue;
            }
            const { response } = answer;
            const routeChanged = isRouteChange(answer);
            const status = response.status;
            const body = answer.body as PlanState | null;
            if (status === 409) {
              const refusal = routeChanged ? { routeChanged: true as const } : {};
              markEntry(entry, { status: "conflict", lastHttpStatus: status, ...refusal });
              results.push({ ...resultFromEntry(entry, "conflict"), ...refusal });
              continue;
            }
            // The server always answers with JSON. A login page of a pub's Wi-Fi does not, whatever its status is.
            // A 401 tells an account's row only that the session is not back yet. A session that ended takes the row away.
            const notAnswered = !body || (status === 401 && typeof entry.owner === "string");
            const outcome = notAnswered ? "offline" : classifyActionOutcome(status);
            if (outcome === "confirmed") {
              if (entry.body.type === "arrived" && entry.body.venueId) setActivePlanCheckedInAt(entry.planId, entry.body.venueId, entry.createdAt);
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
            const fallbackRetryAt = status < 500 ? now + RETRY_DELAY_MS : undefined;
            markEntry(entry, { lastHttpStatus: status, retryAt: Number.isFinite(retryAt) && retryAt > now ? retryAt : fallbackRetryAt });
            results.push(resultFromEntry(entry, "offline"));
          } catch (error) {
            if (maySend(entry)) results.push(resultFromEntry(entry, "offline"));
            if (!(error instanceof NoAnswerError)) continue;
            // Nothing else gets through either, and a person can be waiting for this run.
            for (const other of pending) tried.add(other.id);
            break;
          }
        }
        return results;
      } finally {
        flushPromise = null;
        scheduleRetry();
        queueMicrotask(() => {
          if (listPlanMutationOutbox().some((row) => row.status === "pending" && !tried.has(row.id) && maySend(row) && isDue(row))) {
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
 * Hand over this plan's refused and lost taps and drop them from the outbox. Such
 * a row stays put until Night mode takes it, so a refusal the site-wide
 * host replayed on another page is still shown once when the drinker is back.
 */
export function takeRefusedPlanMutations(planId: string, mine: (row: PlanMutationOutboxEntry) => boolean = () => true): PlanMutationFlushResult[] {
  const refused = listPlanMutationOutbox(planId).filter(
    (row): row is PlanMutationOutboxEntry & { status: Exclude<PlanMutationOutboxEntry["status"], "pending"> } => row.status !== "pending" && mine(row),
  );
  if (refused.length === 0) return [];
  writeAll(readAll().filter((row) => !refused.some((gone) => gone.id === row.id)));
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
      result.outcome !== "conflict" &&
      result.outcome !== "lost"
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
  unsaved = [];
  flushPromise = null;
  endingPlans.clear();
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(PLAN_MUTATION_OUTBOX_KEY);
    } catch {
      // ignore
    }
  }
}
