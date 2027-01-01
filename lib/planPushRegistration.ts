import { providerOwnsSession } from "@/lib/authProviderRevision";
import { messageNotificationSessionFromToken } from "@/lib/messageNotificationSession";
import { deviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { authedActionFetch } from "@/lib/authedFetch";
import { clearDeliveredNativeMessagePush } from "@/lib/nativePush";
import { forgetTabSignIn, noteTabSignIn, tokenAddress, tokenUserId } from "@/lib/guestPlanProof";
import { claimHeldPrices, heldPriceTicket } from "@/lib/heldPrice";
import { holdGuestPlanForTabSignIn, keepTabPlanForSignIn } from "@/lib/planSignIn";
import { discardBody } from "@/lib/responseBody";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";
import type { PushPlatform } from "@/lib/pushTokenStore";
import {
  isPlanPushAttempt, parsePlanPushBinding, planPushCanReplace, planPushDelivers, planPushSessionKey, serialisePlanPushBinding,
  SIGNED_OUT_PLAN_PUSH_SESSION, transitionPlanPushBinding, transitionPlanPushSession,
  type PlanPushBinding as Binding, type PlanPushBindingEvent, type PlanPushSession, type PlanPushSessionEvent,
} from "@/lib/planPushLifecycle";

const BINDING_KEY = "pubmax:plan-push-binding";
const BINDING_EVENT = "pubmax:plan-push-binding-change";
const SEQUENCE_KEY = "pubmax:plan-push-sequence";
const GENERATIONS_KEY = "pubmax:plan-push-generations";
const SESSION_KEY_PREFIX = "pubmax:plan-push-session:";
let session: PlanPushSession = SIGNED_OUT_PLAN_PUSH_SESSION;
let currentBinding: Binding | null = null;
let lastSequence = 0;
function notifyBindingChange(): void {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(BINDING_EVENT));
}
export function subscribePlanPushBinding(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onStorage = (event: StorageEvent) => {
    if (event.key === BINDING_KEY || event.key === null) listener();
  };
  window.addEventListener(BINDING_EVENT, listener);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(BINDING_EVENT, listener);
    window.removeEventListener("storage", onStorage);
  };
}
class PlanPushOwnershipConflict extends Error {}
let departures = 0;
export function beginPlanPushDeparture(): () => void {
  departures += 1;
  return () => { departures -= 1; };
}

function storage(): Storage {
  const result = safeLocalStorage();
  if (!result) throw new Error("Couldn't turn on plan alerts. Allow this site to store data on your device.");
  return result;
}
function readGenerations(): Map<string, number> {
  const raw = storage().getItem(GENERATIONS_KEY);
  if (!raw) return new Map();
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Couldn't turn on plan alerts. Allow this site to store data on your device.");
  const entries = Object.entries(value).filter(([, generation]) => Number.isSafeInteger(generation) && (generation as number) >= 0) as Array<[string, number]>;
  return new Map(entries);
}
function rememberGeneration(token: string, generation: number): void {
  const generations = readGenerations();
  generations.set(token, generation);
  storage().setItem(GENERATIONS_KEY, JSON.stringify(Object.fromEntries(generations)));
}
function sessionScope(): { userId: string | null; sessionId: string | null } {
  return session.phase === "signed-out" ? { userId: null, sessionId: null } : session;
}
function sessionIs(userId: string, sessionId: string): boolean {
  return session.phase === "ready" && session.userId === userId && session.sessionId === sessionId;
}
function dispatchSession(event: PlanPushSessionEvent): boolean {
  const next = transitionPlanPushSession(session, event);
  if (next === session) return false;
  session = next;
  return true;
}
/** Records a confirmed generation for its own session. Returns false when the session changed while the request ran. */
function rememberSessionGeneration(userId: string, sessionId: string, token: string, generation: number): boolean {
  if (!dispatchSession({ type: "generation-confirmed", userId, sessionId, token, generation }) || session.phase !== "ready") return false;
  const tabStorage = safeSessionStorage();
  if (!tabStorage) throw new Error("Couldn't turn on plan alerts. Allow this site to store data on your device.");
  tabStorage.setItem(`${SESSION_KEY_PREFIX}${planPushSessionKey(userId, sessionId)}`, JSON.stringify([...session.generations]));
  return true;
}
function loadSessionGenerations(key: string | null): Map<string, number> | null {
  if (!key) return null;
  try {
    const tabStorage = safeSessionStorage();
    if (!tabStorage) return null;
    const saved = tabStorage.getItem(`${SESSION_KEY_PREFIX}${key}`);
    if (saved) {
      const rows: unknown = JSON.parse(saved);
      if (!Array.isArray(rows) || !rows.every(row => Array.isArray(row) && typeof row[0] === "string" && Number.isSafeInteger(row[1]) && row[1] >= 0)) return null;
      return new Map(rows as Array<[string, number]>);
    }
    const generations = readGenerations();
    tabStorage.setItem(`${SESSION_KEY_PREFIX}${key}`, JSON.stringify([...generations]));
    return generations;
  } catch { return null; }
}
/** Pin server-issued generations for this auth session, including reloads. */
export function startPlanPushSession(userId: string | null, sessionId: string | null = null): void {
  const key = planPushSessionKey(userId, sessionId);
  const current = sessionScope();
  if (planPushSessionKey(current.userId, current.sessionId) === key) return;
  if (dispatchSession({ type: "session-changed", userId, sessionId, generations: loadSessionGenerations(key) })) notifyBindingChange();
}
function readBinding(): Binding | null {
  let raw: string | null;
  try {
    const local = safeLocalStorage();
    if (!local) return currentBinding;
    raw = local.getItem(BINDING_KEY);
  } catch { return currentBinding; }
  if (!raw) {
    currentBinding = null;
    return null;
  }
  const binding = parsePlanPushBinding(JSON.parse(raw));
  if (!binding) throw new Error("Couldn't turn on plan alerts. Allow this site to store data on your device.");
  currentBinding = binding;
  return currentBinding;
}
/** Applies one event to a binding snapshot and stores the result. Returns false when the event was refused. */
function dispatchBinding(from: Binding | null, event: PlanPushBindingEvent): boolean {
  const next = transitionPlanPushBinding(from, event);
  if (next === from) return false;
  if (next) storage().setItem(BINDING_KEY, serialisePlanPushBinding(next));
  else storage().removeItem(BINDING_KEY);
  currentBinding = next;
  notifyBindingChange();
  return true;
}
export function forgetDeletedAccountPlanPush(userId: string): void {
  try {
    const binding = readBinding();
    if (binding?.userId !== userId) return;
    const generations = readGenerations();
    generations.delete(binding.token);
    storage().setItem(GENERATIONS_KEY, JSON.stringify(Object.fromEntries(generations)));
    dispatchBinding(binding, { type: "account-deleted", userId });
  } catch {
    currentBinding = null;
    notifyBindingChange();
  }
}
function nextSequence(): number {
  const saved = Number(storage().getItem(SEQUENCE_KEY) ?? 0);
  if (!Number.isSafeInteger(saved) || saved < 0) throw new Error("Couldn't turn on plan alerts. Allow this site to store data on your device.");
  lastSequence = Math.max(Date.now(), lastSequence + 1, saved + 1);
  if (!Number.isSafeInteger(lastSequence)) throw new Error("Couldn't turn on plan alerts. Allow this site to store data on your device.");
  storage().setItem(SEQUENCE_KEY, String(lastSequence));
  return lastSequence;
}
export function planPushEnabled(userId: string): boolean {
  try { return planPushDelivers(readBinding(), userId, sessionScope().sessionId); } catch { return false; }
}
async function detachForReplacement(binding: Binding, userId: string, signal?: AbortSignal): Promise<boolean> {
  const removal = releasePlanPush(userId);
  const sequence = lastSequence;
  await removal;
  return !signal?.aborted && departures === 0 && sessionIs(userId, binding.sessionId) && providerOwnsSession("supabase", userId) && deviceAccountOwner(storage()) === userId && Number(storage().getItem(SEQUENCE_KEY)) === sequence;
}
export async function enablePlanPush(token: string, platform: PushPlatform, userId: string, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return false;
  if (departures > 0 || !providerOwnsSession("supabase", userId) || deviceAccountOwner(storage()) !== userId) throw new Error("Couldn't update plan alerts. Try again.");
  if (session.phase !== "ready" || session.userId !== userId) throw new Error("Still signing you in. Try again.");
  const { sessionId } = session;
  const current = readBinding();
  if (current && !planPushCanReplace(current, userId, sessionId, token)) throw new Error("Another account still gets plan alerts here. Turn those off first.");
  if (current && current.token !== token && !await detachForReplacement(current, userId, signal)) return false;
  const generation = session.phase === "ready" ? session.generations.get(token) ?? 0 : 0;
  const sequence = nextSequence();
  dispatchBinding(current, { type: "registration-started", token, platform, userId, sessionId, sequence });
  try {
    const response = await authedActionFetch("/api/push-tokens", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, platform, planUpdates: true, sequence, generation }), signal,
    }, { requiresIdentity: true });
    const status = response.status;
    if (!response.ok) {
      discardBody(response);
      if (status === 409) throw new Error("Sign out and sign in again before turning on plan alerts.");
      return false;
    }
    const result = await response.json() as { generation?: unknown };
    if (!Number.isSafeInteger(result.generation) || (result.generation as number) < 0) throw new Error("Couldn't confirm plan alerts. Try again.");
    const latest = readBinding();
    const attempt = { token, userId, sequence };
    if (signal?.aborted || !isPlanPushAttempt(latest, attempt)) return false;
    rememberGeneration(token, result.generation as number);
    if (!rememberSessionGeneration(userId, sessionId, token, result.generation as number)) throw new Error("Still signing you in. Try again.");
    return dispatchBinding(latest, { type: "registration-confirmed", ...attempt });
  } finally {
    if (signal?.aborted) {
      const latest = readBinding();
      if (isPlanPushAttempt(latest, { token, userId, sequence }) && latest.sessionId === sessionId) await releasePlanPush(userId);
    }
  }
}
export async function releasePlanPush(expectedUserId?: string, incomingBearer?: string): Promise<void> {
  const binding = readBinding();
  if (!binding || (expectedUserId && binding.userId !== expectedUserId)) {
    return;
  }
  const sequence = nextSequence();
  dispatchBinding(binding, { type: "release-started", sequence });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new DOMException("Plan alert removal timed out.", "TimeoutError")), 3000);
  const tray = incomingBearer || departures > 0
    ? Promise.race([
      clearDeliveredNativeMessagePush(controller.signal),
      new Promise<void>(resolve => controller.signal.addEventListener("abort", () => resolve(), { once: true })),
    ]).catch(() => undefined)
    : undefined;
  try {
    const init: RequestInit = {
      method: "PATCH", headers: { "content-type": "application/json", ...(incomingBearer ? { authorization: `Bearer ${incomingBearer}` } : {}) },
      body: JSON.stringify({ token: binding.token, platform: binding.platform, sequence, expectedUserId: binding.userId, expectedSessionId: binding.sessionId }), signal: controller.signal,
    };
    const response = incomingBearer ? await fetch("/api/push-tokens", init) : await authedActionFetch("/api/push-tokens", init, { requiresIdentity: true });
    const status = response.status;
    if (!response.ok) {
      discardBody(response);
      if (status === 409) throw new PlanPushOwnershipConflict("Plan alert ownership changed.");
      throw new Error("Couldn't turn off plan alerts. Try again.");
    }
    const result = await response.json() as { generation?: unknown };
    if (!Number.isSafeInteger(result.generation) || (result.generation as number) < 1) throw new Error("Couldn't confirm plan alerts are off. Try again.");
    const latest = readBinding();
    const attempt = { token: binding.token, userId: binding.userId, sequence };
    if (isPlanPushAttempt(latest, attempt)) {
      rememberGeneration(binding.token, result.generation as number);
      const keep = !incomingBearer && departures === 0 && rememberSessionGeneration(binding.userId, binding.sessionId, binding.token, result.generation as number);
      dispatchBinding(latest, { type: "release-confirmed", keep, ...attempt });
    }
  } finally {
    await tray;
    clearTimeout(timeout);
  }
}

/** Reconcile a device before a different account's session is installed. */
export async function preparePlanPushAccount(accessToken: string): Promise<void> {
  if (typeof window === "undefined") return;
  const binding = readBinding();
  if (!binding) return;
  let userId: unknown;
  try {
    const payload = accessToken.split(".")[1];
    if (payload) userId = (JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/"))) as { sub?: unknown }).sub;
  } catch { /* The auth client will reject this token. */ }
  if (typeof userId !== "string" || !userId) throw new Error("Couldn't check your account. Try again.");
  const incomingSession = messageNotificationSessionFromToken(accessToken, userId);
  if (!incomingSession) throw new Error("Couldn't check your account. Try again.");
  if (binding.userId !== userId || binding.sessionId !== incomingSession) {
    const tabStorage = safeSessionStorage();
    if (!tabStorage) throw new Error("Couldn't check your account. Try again.");
    try { await releasePlanPush(binding.userId, accessToken); }
    catch (error) {
      const sessionUser = sessionScope().userId;
      if (!(error instanceof PlanPushOwnershipConflict) || !sessionUser || sessionUser === userId) throw error;
      await releasePlanPush(binding.userId);
    }
    const generations = readGenerations();
    tabStorage.setItem(`${SESSION_KEY_PREFIX}${planPushSessionKey(userId, incomingSession)}`, JSON.stringify([...generations]));
    dispatchSession({ type: "generations-reset", userId, sessionId: incomingSession, generations });
  }
}

export async function withPlanPushAccount<T>(accessToken: string, install: () => Promise<T>): Promise<T> {
  const endDeparture = beginPlanPushDeparture();
  try {
    await preparePlanPushAccount(accessToken);
    return await install();
  } finally { endDeparture(); }
}

type InstalledSession = { ok: boolean } | { data?: { session: unknown }; error: unknown } | null;

function sessionInstalled(result: InstalledSession): boolean {
  if (!result) return false;
  return "ok" in result ? result.ok : !result.error && Boolean(result.data?.session);
}

/**
 * A person signing in on this tab, so the guest here is this account. Never for a session restored without them.
 * The proof goes again when the session was not installed.
 * `returned` is a link or a provider that came back: the tab that asked kept its Plan then, and this page may show another guest's.
 */
export async function withTabSignIn<T extends InstalledSession>(accessToken: string, install: () => Promise<T>, returned = false): Promise<T> {
  return withPlanPushAccount(accessToken, async () => {
    if (!returned) keepTabPlanForSignIn(safeLocalStorage(), safeSessionStorage());
    // Read before the install, which clears this tab. A sign-in that came back carries its own ticket.
    const heldPrices = returned ? undefined : heldPriceTicket();
    const address = await tokenAddress(accessToken);
    noteTabSignIn(safeSessionStorage(), accessToken, address);
    const takeBackPlan = holdGuestPlanForTabSignIn(safeLocalStorage(), safeSessionStorage(), accessToken, address);
    let installed = false;
    try {
      const result = await install();
      installed = sessionInstalled(result);
      if (installed) claimHeldPrices(heldPrices, tokenUserId(accessToken));
      return result;
    } finally {
      if (!installed) {
        forgetTabSignIn(safeSessionStorage(), accessToken);
        takeBackPlan();
      }
    }
  });
}

export async function refreshPlanPush(token: string, platform: PushPlatform): Promise<boolean> {
  const binding = readBinding();
  const owned = (from: Binding) => from.userId === sessionScope().userId && from.sessionId === sessionScope().sessionId && departures === 0;
  if (!binding || binding.phase === "off" || binding.platform !== platform || !owned(binding)) return false;
  if (binding.token === token && binding.phase === "on") return true;
  if (binding.token !== token) {
    const removal = releasePlanPush(binding.userId);
    const sequence = lastSequence;
    await removal;
    if (Number(storage().getItem(SEQUENCE_KEY)) !== sequence) return false;
  }
  if (!owned(binding)) return false;
  if (binding.token !== token) dispatchBinding(binding, { type: "token-rotated", token });
  return enablePlanPush(token, platform, binding.userId);
}
