import { providerOwnsSession } from "@/lib/authProviderRevision";
import { messageNotificationSessionFromToken } from "@/lib/messageNotificationSession";
import { deviceAccountOwner } from "@/lib/deviceAccountIdentity";
import { authedActionFetch } from "@/lib/authedFetch";
import { discardBody } from "@/lib/responseBody";
import { safeLocalStorage, safeSessionStorage } from "@/lib/safeStorage";
import type { PushPlatform } from "@/lib/pushTokenStore";

const BINDING_KEY = "pubmax:plan-push-binding";
const BINDING_EVENT = "pubmax:plan-push-binding-change";
const SEQUENCE_KEY = "pubmax:plan-push-sequence";
const GENERATIONS_KEY = "pubmax:plan-push-generations";
const SESSION_KEY_PREFIX = "pubmax:plan-push-session:";
let sessionUser: string | null = null;
let sessionKey: string | null = null;
let currentSessionId: string | null = null;
let sessionGenerations: Map<string, number> | null = null;
type Binding = { token: string; platform: PushPlatform; userId: string; sessionId: string; enabled: boolean; registered?: boolean; sequence: number };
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
  if (!result) throw new Error("Plan alerts need device storage.");
  return result;
}
function readGenerations(): Map<string, number> {
  const raw = storage().getItem(GENERATIONS_KEY);
  if (!raw) return new Map();
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Plan alerts need device storage.");
  const entries = Object.entries(value).filter(([, generation]) => Number.isSafeInteger(generation) && (generation as number) >= 0) as Array<[string, number]>;
  return new Map(entries);
}
function rememberGeneration(token: string, generation: number): void {
  const generations = readGenerations();
  generations.set(token, generation);
  storage().setItem(GENERATIONS_KEY, JSON.stringify(Object.fromEntries(generations)));
}
function rememberSessionGeneration(token: string, generation: number): void {
  if (!sessionGenerations || !sessionKey) throw new Error("Account session is not ready. Try again.");
  sessionGenerations.set(token, generation);
  const tabStorage = safeSessionStorage();
  if (!tabStorage) throw new Error("Plan alerts need device storage.");
  tabStorage.setItem(`${SESSION_KEY_PREFIX}${sessionKey}`, JSON.stringify([...sessionGenerations]));
}
/** Pin server-issued generations for this auth session, including reloads. */
export function startPlanPushSession(userId: string | null, sessionId: string | null = null): void {
  const key = userId && sessionId ? `${userId}:${sessionId}` : null;
  if (sessionKey === key) return;
  sessionKey = key;
  sessionUser = userId;
  currentSessionId = sessionId;
  notifyBindingChange();
  sessionGenerations = null;
  if (!key) return;
  try {
    const tabStorage = safeSessionStorage();
    if (!tabStorage) return;
    const saved = tabStorage.getItem(`${SESSION_KEY_PREFIX}${key}`);
    if (saved) {
      const rows: unknown = JSON.parse(saved);
      if (!Array.isArray(rows) || !rows.every(row => Array.isArray(row) && typeof row[0] === "string" && Number.isSafeInteger(row[1]) && row[1] >= 0)) return;
      sessionGenerations = new Map(rows as Array<[string, number]>);
    } else {
      const generations = readGenerations();
      tabStorage.setItem(`${SESSION_KEY_PREFIX}${key}`, JSON.stringify([...generations]));
      sessionGenerations = generations;
    }
  } catch { sessionGenerations = null; }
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
  const value: unknown = JSON.parse(raw);
  if (!value || typeof value !== "object") throw new Error("Plan alerts need device storage.");
  const row = value as Record<string, unknown>;
  if (typeof row.token !== "string" || typeof row.userId !== "string" || typeof row.sessionId !== "string" || !["web", "ios", "android"].includes(String(row.platform)) || typeof row.enabled !== "boolean" || (row.registered !== undefined && typeof row.registered !== "boolean") || !Number.isSafeInteger(row.sequence) || (row.sequence as number) < 1) throw new Error("Plan alerts need device storage.");
  currentBinding = row as Binding;
  return currentBinding;
}
function writeBinding(binding: Binding): void {
  storage().setItem(BINDING_KEY, JSON.stringify(binding));
  currentBinding = binding;
  notifyBindingChange();
}
function clearBinding(): void {
  storage().removeItem(BINDING_KEY);
  currentBinding = null;
  notifyBindingChange();
}
export function forgetDeletedAccountPlanPush(userId: string): void {
  try {
    const binding = readBinding();
    if (binding?.userId !== userId) return;
    const generations = readGenerations();
    generations.delete(binding.token);
    storage().setItem(GENERATIONS_KEY, JSON.stringify(Object.fromEntries(generations)));
    clearBinding();
  } catch {
    currentBinding = null;
    notifyBindingChange();
  }
}
function nextSequence(): number {
  const saved = Number(storage().getItem(SEQUENCE_KEY) ?? 0);
  if (!Number.isSafeInteger(saved) || saved < 0) throw new Error("Plan alerts need device storage.");
  lastSequence = Math.max(Date.now(), lastSequence + 1, saved + 1);
  if (!Number.isSafeInteger(lastSequence)) throw new Error("Plan alerts need device storage.");
  storage().setItem(SEQUENCE_KEY, String(lastSequence));
  return lastSequence;
}
export function planPushEnabled(userId: string): boolean {
  try { const binding = readBinding(); return binding?.userId === userId && binding.sessionId === currentSessionId && binding.enabled; } catch { return false; }
}
async function detachForReplacement(binding: Binding, userId: string, signal?: AbortSignal): Promise<boolean> {
  const removal = releasePlanPush(userId);
  const sequence = lastSequence;
  await removal;
  return !signal?.aborted && departures === 0 && sessionUser === userId && currentSessionId === binding.sessionId && !!sessionGenerations && providerOwnsSession("supabase", userId) && deviceAccountOwner(storage()) === userId && Number(storage().getItem(SEQUENCE_KEY)) === sequence;
}
function canUseBinding(binding: Binding, userId: string, sessionId: string, token: string): boolean {
  return binding.userId === userId && binding.sessionId === sessionId && (binding.token === token || !binding.enabled);
}
export async function enablePlanPush(token: string, platform: PushPlatform, userId: string, signal?: AbortSignal, optIn = false): Promise<boolean> {
  if (signal?.aborted) return false;
  if (departures > 0 || !providerOwnsSession("supabase", userId) || deviceAccountOwner(storage()) !== userId) throw new Error("Account is changing. Try again.");
  if (sessionUser !== userId || !currentSessionId || !sessionGenerations) throw new Error("Account session is not ready. Try again.");
  const current = readBinding();
  if (current && !canUseBinding(current, userId, currentSessionId, token)) throw new Error("Remove the previous Plan alerts first.");
  if (current && current.token !== token && !await detachForReplacement(current, userId, signal)) return false;
  const generation = sessionGenerations?.get(token) ?? 0;
  const sequence = nextSequence();
  const binding: Binding = { token, platform, userId, sessionId: currentSessionId, enabled: current?.enabled ?? false, registered: false, sequence };
  writeBinding(binding);
  try {
    const response = await authedActionFetch("/api/push-tokens", {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, platform, planUpdates: true, sequence, generation, ...(optIn ? { optIn: true } : {}) }), signal,
    }, { requiresIdentity: true });
    const status = response.status;
    if (!response.ok) {
      discardBody(response);
      if (status === 409) throw new Error("Sign out and sign in again before turning on Plan alerts.");
      return false;
    }
    const result = await response.json() as { generation?: unknown };
    if (!Number.isSafeInteger(result.generation) || (result.generation as number) < 0) throw new Error("Could not confirm Plan alerts. Try again.");
    const latest = readBinding();
    if (!latest || latest.token !== token || latest.userId !== userId || latest.sequence !== sequence || signal?.aborted) return false;
    rememberGeneration(token, result.generation as number);
    rememberSessionGeneration(token, result.generation as number);
    writeBinding({ ...binding, enabled: true, registered: true });
    return true;
  } finally {
    if (signal?.aborted) {
      const latest = readBinding();
      if (latest?.token === token && latest.userId === userId && latest.sessionId === binding.sessionId && latest.sequence === sequence) await releasePlanPush(userId);
    }
  }
}
export async function releasePlanPush(expectedUserId?: string, incomingBearer?: string, optOut = false): Promise<void> {
  const binding = readBinding();
  if (!binding || (expectedUserId && binding.userId !== expectedUserId)) {
    if (optOut && expectedUserId) {
      const response = await authedActionFetch("/api/push-tokens", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ optOut: true }) }, { requiresIdentity: true });
      if (!response.ok) { discardBody(response); throw new Error("Could not turn off Plan alerts. Try again."); }
      discardBody(response);
    }
    return;
  }
  const sequence = nextSequence();
  writeBinding({ ...binding, sequence });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new DOMException("Plan alert removal timed out.", "TimeoutError")), 3000);
  try {
    const init: RequestInit = {
      method: "PATCH", headers: { "content-type": "application/json", ...(incomingBearer ? { authorization: `Bearer ${incomingBearer}` } : {}) },
      body: JSON.stringify({ token: binding.token, platform: binding.platform, sequence, expectedUserId: binding.userId, expectedSessionId: binding.sessionId, ...(optOut ? { optOut: true } : {}) }), signal: controller.signal,
    };
    const response = incomingBearer ? await fetch("/api/push-tokens", init) : await authedActionFetch("/api/push-tokens", init, { requiresIdentity: true });
    const status = response.status;
    if (!response.ok) {
      discardBody(response);
      if (status === 409) throw new PlanPushOwnershipConflict("Plan alert ownership changed.");
      throw new Error("Could not turn off Plan alerts. Try again.");
    }
    const result = await response.json() as { generation?: unknown };
    if (!Number.isSafeInteger(result.generation) || (result.generation as number) < 1) throw new Error("Could not confirm Plan alert removal. Try again.");
    const latest = readBinding();
    if (latest?.token === binding.token && latest.userId === binding.userId && latest.sequence === sequence) {
      rememberGeneration(binding.token, result.generation as number);
      if (!incomingBearer && departures === 0 && sessionUser === binding.userId && currentSessionId === binding.sessionId && sessionGenerations && sessionKey) {
        rememberSessionGeneration(binding.token, result.generation as number);
        writeBinding({ ...binding, sequence, enabled: false });
      } else clearBinding();
    }
  } finally { clearTimeout(timeout); }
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
  if (typeof userId !== "string" || !userId) throw new Error("Account could not be confirmed.");
  const incomingSession = messageNotificationSessionFromToken(accessToken, userId);
  if (!incomingSession) throw new Error("Account could not be confirmed.");
  if (binding.userId !== userId || binding.sessionId !== incomingSession) {
    const tabStorage = safeSessionStorage();
    if (!tabStorage) throw new Error("Account could not be confirmed.");
    try { await releasePlanPush(binding.userId, accessToken); }
    catch (error) {
      if (!(error instanceof PlanPushOwnershipConflict) || !sessionUser || sessionUser === userId) throw error;
      await releasePlanPush(binding.userId);
    }
    const generations = readGenerations();
    tabStorage.setItem(`${SESSION_KEY_PREFIX}${userId}:${incomingSession}`, JSON.stringify([...generations]));
    if (sessionUser === userId && currentSessionId === incomingSession) sessionGenerations = generations;
  }
}

export async function withPlanPushAccount<T>(accessToken: string, install: () => Promise<T>): Promise<T> {
  const endDeparture = beginPlanPushDeparture();
  try {
    await preparePlanPushAccount(accessToken);
    return await install();
  } finally { endDeparture(); }
}

export async function refreshPlanPush(token: string, platform: PushPlatform): Promise<boolean> {
  const binding = readBinding();
  if (!binding?.enabled || binding.platform !== platform || binding.userId !== sessionUser || binding.sessionId !== currentSessionId || departures > 0) return false;
  if (binding.token === token && binding.registered !== false) return true;
  if (binding.token !== token) {
    const removal = releasePlanPush(binding.userId);
    const sequence = lastSequence;
    await removal;
    if (Number(storage().getItem(SEQUENCE_KEY)) !== sequence) return false;
  }
  if (sessionUser !== binding.userId || currentSessionId !== binding.sessionId || departures > 0) return false;
  if (binding.token !== token) writeBinding({ ...binding, token, registered: false });
  return enablePlanPush(token, platform, binding.userId);
}
