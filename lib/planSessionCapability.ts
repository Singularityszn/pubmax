import type { PlanMemberRole } from "@/lib/plan";
import { signedInActionFetch } from "@/lib/authedFetch";
import {
  providerHasAnswered,
  providerOwnsSession,
  readProviderAccountSignal,
  readProviderAnsweredAccountSignal,
  readProviderAuthState,
} from "@/lib/authProviderRevision";
import { browserResumePersistence } from "@/lib/authResumePersistence";
import { readResumePersistedAccount } from "@/lib/authSessionResumeClient";
import { discardBody } from "@/lib/responseBody";

type VolatileCapability = { token: string; collaborationAuthorized: boolean; role: PlanMemberRole | null };

const volatile = new Map<string, VolatileCapability>();
const restoration = new Map<string, Promise<VolatileCapability | null>>();
const restorationAbort = new Map<string, AbortController>();
const legacyRecovery = new Map<string, string>();
export const PLAN_HTTP_ONLY_SESSION = "__pubmax_http_only_plan_session__";
/** Keep invite and route surfaces from waiting forever on a stalled session read. */
export const PLAN_SESSION_RESTORE_TIMEOUT_MS = 5_000;
const INVITE_MISS_WINDOW_MS = 30_000;
let inviteMiss: { planId: string; account: AbortSignal; at: number } | null = null;

export class PlanSessionUnavailableError extends Error {
  constructor() {
    super("Plan session temporarily unavailable.");
    this.name = "PlanSessionUnavailableError";
  }
}

function deviceStorage(): Storage | null {
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * A Plan seat request speaks for the account its read credential names, so it
 * waits until that credential names this device's account, or nobody. An
 * account change starts the new account's save at once; a save that failed
 * leaves the previous account's credential, which is cleared first.
 */
async function settlePlanAccountCookie(): Promise<void> {
  const answered = () => providerHasAnswered(readProviderAuthState("supabase"));
  const named = () => readResumePersistedAccount(deviceStorage());
  const saved = named();
  if (saved !== null && answered() && providerOwnsSession("supabase", saved)) return;
  await browserResumePersistence.settled();
  if (!answered()) return;
  const current = named();
  if (current === null || providerOwnsSession("supabase", current)) return;
  if (!(await browserResumePersistence.clearCookie())) throw new PlanSessionUnavailableError();
}

/** The account wait has its own cap, so a stalled save cannot hold a Plan request. */
async function settlePlanAccountCookieCapped(signal?: AbortSignal): Promise<void> {
  const deadline = planSessionDeadline();
  let onAbort: (() => void) | null = null;
  const aborted = new Promise<never>((_, reject) => {
    if (!signal) return;
    onAbort = () => reject(signal.reason);
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
  });
  aborted.catch(() => undefined);
  try {
    await Promise.race([settlePlanAccountCookie(), deadline.timeout, aborted]);
  } finally {
    deadline.stop();
    if (onAbort) signal?.removeEventListener("abort", onAbort);
  }
}

function planSessionDeadline(onTimeout?: () => void): { timeout: Promise<never>; stop: () => void } {
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      onTimeout?.();
      reject(new PlanSessionUnavailableError());
    }, PLAN_SESSION_RESTORE_TIMEOUT_MS);
  });
  timeout.catch(() => undefined);
  return { timeout, stop: () => { if (timeoutId !== null) clearTimeout(timeoutId); } };
}

async function fetchPlanSession(
  input: RequestInfo | URL,
  init?: RequestInit,
  cancellation?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (cancellation?.aborted) cancel();
  else cancellation?.addEventListener("abort", cancel, { once: true });
  try {
    await settlePlanAccountCookieCapped();
    const deadline = planSessionDeadline(() => controller.abort());
    try {
      return await Promise.race([
        fetch(input, { ...init, signal: controller.signal }),
        deadline.timeout,
      ]);
    } finally {
      deadline.stop();
    }
  } finally {
    cancellation?.removeEventListener("abort", cancel);
  }
}

async function fetchSignedInPlanSession(
  input: RequestInfo | URL,
  init?: RequestInit,
  cancellation?: AbortSignal,
): Promise<Response | null> {
  // Same cancellation contract as fetchPlanSession above: a superseded caller
  // aborts this write too, so a recovery PATCH cannot land after the read that
  // replaced it.
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (cancellation?.aborted) cancel();
  else cancellation?.addEventListener("abort", cancel, { once: true });
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      controller.abort();
      reject(new PlanSessionUnavailableError());
    }, PLAN_SESSION_RESTORE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([
      signedInActionFetch(input, { ...init, signal: controller.signal }),
      timeout,
    ]);
  } finally {
    if (timeoutId !== null) clearTimeout(timeoutId);
    cancellation?.removeEventListener("abort", cancel);
  }
}

// Plans whose last restore settled with no member token, so none is on its way.
const restoredWithout = new Set<string>();

/**
 * Is a member token for this Plan still on its way? True before the first
 * restore and while one runs. False once a token is held, or once a restore or
 * a clear left none.
 */
export function planCapabilityOnItsWay(planId: string): boolean {
  return !volatile.has(planId) && (restoration.has(planId) || !restoredWithout.has(planId));
}

export function planCapabilityEvent(planId: string): string {
  return `pubmax-plan-member-change:${planId}`;
}

export function planAccountClaimEvent(planId: string): string {
  return `pubmax-plan-account-claim:${planId}`;
}

export function readPlanCapabilitySnapshot(planId: string): string {
  const fallback = volatile.get(planId);
  return fallback ? `${fallback.token}|${fallback.collaborationAuthorized ? "1" : "0"}|${fallback.role ?? ""}` : "|0|";
}

export function parsePlanCapabilitySnapshot(snapshot: string): VolatileCapability {
  const [token = "", authorized = "0", rawRole = ""] = snapshot.split("|");
  return {
    token,
    collaborationAuthorized: authorized === "1",
    role: rawRole === "host" || rawRole === "guest" ? rawRole : null,
  };
}

export function writePlanCapability(planId: string, capability: VolatileCapability): void {
  watchAccountBoundary();
  if (inviteMiss?.planId === planId) inviteMiss = null;
  volatile.set(planId, capability);
  restoredWithout.delete(planId);
  // Bearer capabilities are intentionally memory-only. Persisted plan
  // continuity stores role labels, never mutation authority or secrets.
  window.dispatchEvent(new Event(planCapabilityEvent(planId)));
}

/** Drop one Plan's volatile authority and stop any stale restore from replacing it. */
export function clearPlanCapability(planId: string): void {
  if (inviteMiss?.planId === planId) inviteMiss = null;
  volatile.delete(planId);
  legacyRecovery.delete(planId);
  restorationAbort.get(planId)?.abort();
  restorationAbort.delete(planId);
  restoration.delete(planId);
  restoredWithout.add(planId);
  window.dispatchEvent(new Event(planCapabilityEvent(planId)));
}

/** Drop every Plan's volatile authority. A seat belongs to an account, so a new account starts with none. */
function clearAllPlanCapabilities(): void {
  for (const planId of new Set([...volatile.keys(), ...restoration.keys(), ...legacyRecovery.keys()])) clearPlanCapability(planId);
}

let watchedAccount: AbortSignal | null = null;

function watchAccountBoundary(): void {
  const signal = readProviderAnsweredAccountSignal();
  if (signal === watchedAccount) return;
  watchedAccount = signal;
  signal.addEventListener("abort", clearAllPlanCapabilities, { once: true });
}

/** Recover script-inaccessible plan authority without exposing the bearer. */
export function restorePlanCapability(planId: string, reason?: "invite-open" | "invite-reply"): Promise<VolatileCapability | null> {
  watchAccountBoundary();
  // Callers share the read. An ordinary caller still needs full account recovery.
  if (reason !== "invite-reply" && inviteMiss?.planId === planId) inviteMiss = null;
  const current = volatile.get(planId);
  if (current) return Promise.resolve(current);
  const pending = restoration.get(planId);
  if (pending && reason === "invite-reply") {
    // This reply already used the opening read. A retry may have a new guest seat.
    return pending.then(capability => {
      if (inviteMiss?.planId === planId) inviteMiss = null;
      return capability;
    });
  }
  if (pending) return pending;
  let legacyToken = legacyRecovery.get(planId) ?? "";
  try {
    legacyToken ||= sessionStorage.getItem(`pubmax-plan-member:${planId}`)
      ?? sessionStorage.getItem(`pubmaxx:plan-creator-token:v1:${planId}`)
      ?? "";
    if (legacyToken) legacyRecovery.set(planId, legacyToken);
    sessionStorage.removeItem(`pubmax-plan-member:${planId}`);
    sessionStorage.removeItem(`pubmax-plan-collaboration:${planId}`);
    sessionStorage.removeItem(`pubmaxx:plan-creator-token:v1:${planId}`);
  } catch {
    // Storage may be blocked; the HttpOnly session remains the primary path.
  }
  const controller = new AbortController();
  restorationAbort.set(planId, controller);
  let inactiveCookie = false;
  const readResponse = async (response: Response, step: "exchange" | "cookie" | "recovery"): Promise<VolatileCapability | null> => {
      if (controller.signal.aborted) {
        discardBody(response);
        throw new PlanSessionUnavailableError();
      }
      if (response.status >= 500) {
        discardBody(response);
        throw new PlanSessionUnavailableError();
      }
      const body = await response.json().catch(() => null) as { active?: unknown; role?: unknown; collaborationAuthorized?: unknown; code?: unknown } | null;
      if (controller.signal.aborted) throw new PlanSessionUnavailableError();
      if (step === "cookie") inactiveCookie = response.status === 200 && body?.active === false;
      if (step === "recovery" && reason === "invite-open" && inactiveCookie
        && response.status === 404 && body?.code === "PLAN_ACCOUNT_MEMBERSHIP_NOT_FOUND") {
        inviteMiss = { planId, account: readProviderAccountSignal(), at: Date.now() };
      }
      if (body?.active !== true || (body.role !== "host" && body.role !== "guest")) return null;
      const capability: VolatileCapability = {
        token: PLAN_HTTP_ONLY_SESSION,
        collaborationAuthorized: body.collaborationAuthorized === true,
        role: body.role,
      };
      writePlanCapability(planId, capability);
      return capability;
  };
  const request: Promise<VolatileCapability | null> = (async () => {
    try {
      if (legacyToken) {
        const exchange = await fetchPlanSession(`/api/plans/${planId}/session`, {
          method: "POST",
          cache: "no-store",
          headers: { authorization: `Bearer ${legacyToken}` },
        }, controller.signal);
        const exchanged = await readResponse(exchange, "exchange");
        if (exchanged) {
          legacyRecovery.delete(planId);
          return exchanged;
        }
        if (exchange.status !== 401 && exchange.status !== 403) return null;
        legacyRecovery.delete(planId);
      }
      // The read comes first, and the signal rides it: main threads one abort
      // signal through every plan-session fetch so a superseded read cannot
      // land after the one that replaced it.
      const currentResponse = await fetchPlanSession(
        `/api/plans/${planId}/session`,
        { cache: "no-store" },
        controller.signal,
      );
      const current = await readResponse(currentResponse, "cookie");
      if (current || !currentResponse.ok) return current;
      // A new cookie always wins. Only the immediate reply can reuse the
      // account's explicit no-membership answer from opening this invitation.
      if (reason === "invite-reply" && inactiveCookie && !legacyToken && inviteMiss?.planId === planId) {
        const { account, at } = inviteMiss;
        const age = Date.now() - at;
        if (!account.aborted && age >= 0 && age < INVITE_MISS_WINDOW_MS) return null;
      }
      // A signed-in browser that lost its cookie capability recovers it here,
      // once, under one idempotency key. A signed-out caller gets null from
      // fetchSignedInPlanSession and spends no write.
      const recoveryKey = globalThis.crypto?.randomUUID?.()
        ?? `plan-recovery-${Date.now().toString(36)}`;
      const recoveryResponse = await fetchSignedInPlanSession(
        `/api/plans/${planId}/session`,
        {
          method: "PATCH",
          cache: "no-store",
          headers: { "idempotency-key": recoveryKey },
        },
        controller.signal,
      );
      if (!recoveryResponse) {
        return null;
      }
      return await readResponse(recoveryResponse, "recovery");
    } catch (error) {
      if (error instanceof PlanSessionUnavailableError) throw error;
      throw new PlanSessionUnavailableError();
    }
  })().finally(() => {
    if (restoration.get(planId) === request) {
      restoration.delete(planId);
      const left = !volatile.has(planId);
      if (left) restoredWithout.add(planId);
      if (reason === "invite-reply" && inviteMiss?.planId === planId) inviteMiss = null;
      // A written token already sent this event, and each event is a new seat to the crew.
      if (left) window.dispatchEvent(new Event(planCapabilityEvent(planId)));
    }
    if (restorationAbort.get(planId) === controller) restorationAbort.delete(planId);
  });
  restoration.set(planId, request);
  restoredWithout.delete(planId);
  return request;
}

/** Restore a claimed seat for the signed-in account, which also renews its read credential. */
async function renewPlanSeatAccount(planId: string, signal?: AbortSignal): Promise<boolean> {
  try {
    const response = await fetchSignedInPlanSession(`/api/plans/${planId}/session`, {
      method: "PATCH",
      cache: "no-store",
      headers: { "idempotency-key": globalThis.crypto?.randomUUID?.() ?? `plan-renewal-${Date.now().toString(36)}` },
    }, signal);
    if (!response) return false;
    if (!response.ok) {
      discardBody(response);
      return false;
    }
    const body = await response.json().catch(() => null) as { active?: unknown; role?: unknown; collaborationAuthorized?: unknown } | null;
    if (body?.active !== true || (body.role !== "host" && body.role !== "guest")) return false;
    writePlanCapability(planId, { token: PLAN_HTTP_ONLY_SESSION, collaborationAuthorized: body.collaborationAuthorized === true, role: body.role });
    return true;
  } catch {
    return false;
  }
}

type PlanSeatSendOptions = {
  /** Runs right before each send. Throwing stops the request. */
  beforeSend?: () => void;
  /** Runs before each send and before the renewal, so a caller can time each step. */
  onStep?: () => void;
  /** A departing account still owns its seat, so its Stop does not wait for a save. */
  skipAccountWait?: boolean;
};

/**
 * Every browser request that a Plan seat authorizes. It goes only on this
 * account's read credential, and a write refused because that credential
 * lapsed renews the signed-in account once and is sent once more.
 */
export async function fetchPlanSeat(input: string, init?: RequestInit, options: PlanSeatSendOptions = {}): Promise<Response> {
  const signal = init?.signal ?? undefined;
  if (!options.skipAccountWait) await settlePlanAccountCookieCapped(signal);
  const send = () => {
    options.beforeSend?.();
    options.onStep?.();
    return fetch(input, init);
  };
  const response = await send();
  if (response.status !== 401) return response;
  const planId = /^\/api\/plans\/([^/?#]+)/.exec(input)?.[1];
  const body = await response.clone().json().catch(() => null) as { code?: unknown } | null;
  if (!planId || body?.code !== "PLAN_SIGN_IN_REQUIRED") return response;
  options.onStep?.();
  if (!(await renewPlanSeatAccount(planId, signal))) return response;
  discardBody(response);
  return send();
}
