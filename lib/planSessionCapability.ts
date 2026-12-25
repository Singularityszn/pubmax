import type { PlanMemberRole } from "@/lib/plan";
import { getAccessToken } from "@/lib/authClient";
import { compositeActionSignal, signedInActionFetch } from "@/lib/authedFetch";
import {
  providerHasAnswered,
  providerOwnsSession,
  readSupabaseSessionSignal,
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
export const PLAN_SEAT_HEADER = "x-plan-seat";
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

async function settlePlanAccountCookie(read: boolean): Promise<void> {
  if (read && readProviderAuthState("supabase") !== "authenticated") return;
  const answered = () => providerHasAnswered(readProviderAuthState("supabase"));
  const named = () => readResumePersistedAccount(deviceStorage());
  const saved = named();
  if (saved !== null && answered() && providerOwnsSession("supabase", saved)) return;
  await browserResumePersistence.settled();
  if (!answered()) return;
  const current = named();
  if (current === null || providerOwnsSession("supabase", current)) return;
  if (!(await browserResumePersistence.clearCookie()) && !read) throw new PlanSessionUnavailableError();
}

/** The account wait has its own cap, so a stalled save cannot hold a Plan request. */
async function settlePlanAccountCookieCapped(signal?: AbortSignal, read = false): Promise<void> {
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
    await Promise.race([settlePlanAccountCookie(read), deadline.timeout, aborted]);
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

/** A seat rides the Authorization header unless that header carries the account. */
function seatHeaders(init: RequestInit, seat: string | undefined): Headers {
  const headers = new Headers(init.headers);
  if (seat) headers.set("authorization", `Bearer ${seat}`);
  return headers;
}

/** Recover the capability a caller placed in Authorization before the account replaces it. */
function requestedPlanSeat(init: RequestInit, seat: string | undefined): string | undefined {
  if (seat) return seat;
  const authorization = new Headers(init.headers).get("authorization");
  return authorization?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim() || undefined;
}

async function sendPlanRequest(input: string, init: RequestInit, viewer: AbortSignal, seat: string | undefined): Promise<Response> {
  const signal = init.signal ? compositeActionSignal([viewer, init.signal]) : viewer;
  const headers = seatHeaders(init, seat);
  if (readProviderAuthState("supabase") === "authenticated") {
    const deadline = planSessionDeadline();
    try {
      const token = await Promise.race([getAccessToken(), deadline.timeout]);
      // A signed-in viewer never asks as a stranger, or the answer is a preview it would keep.
      if (!token) throw new PlanSessionUnavailableError();
      headers.set(PLAN_SEAT_HEADER, seat || PLAN_HTTP_ONLY_SESSION);
      headers.set("authorization", `Bearer ${token}`);
    } finally {
      deadline.stop();
    }
  }
  if (signal.aborted) throw new PlanSessionUnavailableError();
  const response = await fetch(input, { ...init, cache: "no-store", headers, signal, mode: "same-origin" });
  if (viewer.aborted) {
    discardBody(response);
    throw new PlanSessionUnavailableError();
  }
  return response;
}

async function fetchPlanSession(
  input: string,
  init: RequestInit,
  cancellation: AbortSignal,
  seat: string | undefined,
): Promise<Response> {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (cancellation?.aborted) cancel();
  else cancellation?.addEventListener("abort", cancel, { once: true });
  try {
    const viewer = readSupabaseSessionSignal();
    await settlePlanAccountCookieCapped(viewer, true);
    const deadline = planSessionDeadline(() => controller.abort());
    try {
      return await Promise.race([
        sendPlanRequest(input, { ...init, signal: controller.signal }, viewer, seat),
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

// The viewer each Plan last had the server's own "no seat" answer for.
const seatless = new Map<string, AbortSignal>();

/**
 * Has the server said this viewer holds no seat? A check that is still running,
 * was refused or failed is not that answer, and neither is one given to an
 * account that has since left.
 */
export function planHasNoSeat(planId: string): boolean {
  return seatless.get(planId)?.aborted === false;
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
  seatless.delete(planId);
  restoredWithout.delete(planId);
  // Bearer capabilities are intentionally memory-only. Persisted plan
  // continuity stores role labels, never mutation authority or secrets.
  window.dispatchEvent(new Event(planCapabilityEvent(planId)));
}

/** Drop one Plan's volatile authority and stop any stale restore from replacing it. */
export function clearPlanCapability(planId: string): void {
  if (inviteMiss?.planId === planId) inviteMiss = null;
  volatile.delete(planId);
  seatless.delete(planId);
  legacyRecovery.delete(planId);
  restorationAbort.get(planId)?.abort();
  restorationAbort.delete(planId);
  restoration.delete(planId);
  restoredWithout.add(planId);
  window.dispatchEvent(new Event(planCapabilityEvent(planId)));
}

/**
 * A seat belongs to an account, so a new account starts with none. A pending
 * restoration is not cancelled: it asks again for the account that is here now.
 */
function forgetDepartedAccount(): void {
  inviteMiss = null;
  legacyRecovery.clear();
  for (const planId of [...volatile.keys()]) {
    volatile.delete(planId);
    window.dispatchEvent(new Event(planCapabilityEvent(planId)));
  }
}

let watchedAccount: AbortSignal | null = null;

/** The first answer from a provider is not a departure, so it keeps work started before it. */
function watchAccountBoundary(): void {
  const signal = readProviderAnsweredAccountSignal();
  if (signal === watchedAccount) return;
  watchedAccount = signal;
  signal.addEventListener("abort", forgetDepartedAccount, { once: true });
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
  try {
    const stored = sessionStorage.getItem(`pubmax-plan-member:${planId}`)
      ?? sessionStorage.getItem(`pubmaxx:plan-creator-token:v1:${planId}`);
    if (stored && !legacyRecovery.has(planId)) legacyRecovery.set(planId, stored);
    sessionStorage.removeItem(`pubmax-plan-member:${planId}`);
    sessionStorage.removeItem(`pubmax-plan-collaboration:${planId}`);
    sessionStorage.removeItem(`pubmaxx:plan-creator-token:v1:${planId}`);
  } catch {
    // Storage may be blocked; the HttpOnly session remains the primary path.
  }
  const controller = new AbortController();
  restorationAbort.set(planId, controller);
  const attempt = async (viewer: AbortSignal): Promise<VolatileCapability | null> => {
    const signal = compositeActionSignal([controller.signal, viewer]);
    const legacyToken = legacyRecovery.get(planId) ?? "";
    let inactiveCookie = false;
    const readResponse = async (response: Response, step: "exchange" | "cookie" | "recovery"): Promise<VolatileCapability | null> => {
      if (signal.aborted || response.status >= 500) {
        discardBody(response);
        throw new PlanSessionUnavailableError();
      }
      const body = await response.json().catch(() => null) as { active?: unknown; role?: unknown; collaborationAuthorized?: unknown; code?: unknown } | null;
      if (signal.aborted) throw new PlanSessionUnavailableError();
      if (step === "cookie") inactiveCookie = response.status === 200 && body?.active === false;
      if (step === "recovery" && inactiveCookie
        && response.status === 404 && body?.code === "PLAN_ACCOUNT_MEMBERSHIP_NOT_FOUND") {
        seatless.set(planId, viewer);
        if (reason === "invite-open") inviteMiss = { planId, account: viewer, at: Date.now() };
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
    if (legacyToken) {
      const exchange = await fetchPlanSession(`/api/plans/${planId}/session`, {
        method: "POST",
        cache: "no-store",
      }, signal, legacyToken);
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
    const currentResponse = await fetchPlanSession(`/api/plans/${planId}/session`, { cache: "no-store" }, signal, undefined);
    const current = await readResponse(currentResponse, "cookie");
    if (current || !currentResponse.ok) return current;
    // A new cookie always wins. Only the immediate reply can reuse the
    // account's explicit no-membership answer from opening this invitation.
    if (reason === "invite-reply" && inactiveCookie && !legacyToken && inviteMiss?.planId === planId) {
      const { account, at } = inviteMiss;
      const age = Date.now() - at;
      if (!account.aborted && age >= 0 && age < INVITE_MISS_WINDOW_MS) return null;
    }
    const state = readProviderAuthState("supabase");
    if (viewer.aborted) throw new PlanSessionUnavailableError();
    if (state === "signed-out" && inactiveCookie) seatless.set(planId, viewer);
    if (state === "signed-out" || state === "unavailable") return null;
    const recoveryResponse = await fetchSignedInPlanSession(
      `/api/plans/${planId}/session`,
      {
        method: "PATCH",
        cache: "no-store",
        headers: { "idempotency-key": globalThis.crypto?.randomUUID?.() ?? `plan-recovery-${Date.now().toString(36)}` },
      },
      signal,
    );
    return recoveryResponse ? await readResponse(recoveryResponse, "recovery") : null;
  };
  const request: Promise<VolatileCapability | null> = (async () => {
    // A read that the viewer outlived, including the first answer from
    // Supabase, is asked again for the viewer who is here now.
    for (;;) {
      const viewer = readSupabaseSessionSignal();
      try {
        return await attempt(viewer);
      } catch (error) {
        if (controller.signal.aborted || !viewer.aborted) {
          throw error instanceof PlanSessionUnavailableError ? error : new PlanSessionUnavailableError();
        }
      }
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
    if (signal?.aborted || body?.active !== true || (body.role !== "host" && body.role !== "guest")) return false;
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
  /**
   * The Plan capability this request speaks for. Name it here, not in the
   * Authorization header: a signed-in request sends the account there and the seat
   * beside it. Omit it to use the HTTP-only member cookie.
   */
  seat?: string;
};

export async function fetchPlanSeat(input: string, init?: RequestInit, options: PlanSeatSendOptions = {}): Promise<Response> {
  const viewer = readSupabaseSessionSignal();
  const signal = init?.signal ?? undefined;
  const method = init?.method?.toUpperCase() ?? "GET";
  const read = method === "GET" || method === "HEAD";
  const seat = requestedPlanSeat(init ?? {}, options.seat);
  if (!options.skipAccountWait) await settlePlanAccountCookieCapped(signal, read);
  const send = () => {
    if (viewer.aborted && !options.skipAccountWait) throw new PlanSessionUnavailableError();
    options.beforeSend?.();
    options.onStep?.();
    return sendPlanRequest(input, init ?? {}, viewer, seat);
  };
  const response = await send();
  if (read || response.status !== 401) return response;
  const planId = /^\/api\/plans\/([^/?#]+)/.exec(input)?.[1];
  const body = await response.clone().json().catch(() => null) as { code?: unknown } | null;
  if (viewer.aborted || !planId || body?.code !== "PLAN_SIGN_IN_REQUIRED") return response;
  options.onStep?.();
  if (!(await renewPlanSeatAccount(planId, signal ? compositeActionSignal([viewer, signal]) : viewer))) return response;
  discardBody(response);
  return send();
}
