import { safeLocalStorage } from "@/lib/safeStorage";
import type { PushTokenInput } from "@/lib/pushTokenStore";

type PushSession = { user: { id: string }; access_token: string };
const DEVICE_KEY = "pubmax:push-device:v1";
const CONSENT_PREFIX = "pubmax:plan-push-consent:v1:";
let session: PushSession | null = null;
let operations = Promise.resolve(true);

function deviceRegistration(): PushTokenInput | null {
  try {
    const value = JSON.parse(safeLocalStorage()?.getItem(DEVICE_KEY) ?? "null");
    return value && typeof value.token === "string" &&
      (value.platform === "web" || value.platform === "ios" || value.platform === "android")
      ? { token: value.token, platform: value.platform } : null;
  } catch { return null; }
}

function hasPlanPushConsent(userId: string): boolean {
  try { return safeLocalStorage()?.getItem(CONSENT_PREFIX + userId) === "1"; }
  catch { return false; }
}

export function hasCurrentPlanPushConsent(): boolean | null {
  return session ? hasPlanPushConsent(session.user.id) : null;
}

function queue(operation: () => Promise<boolean>): Promise<boolean> {
  operations = operations.then(operation).catch(() => false);
  return operations;
}

async function post(input: PushTokenInput, owner: PushSession | null, signal?: AbortSignal, method: "POST" | "PATCH" = "POST"): Promise<boolean> {
  const response = await fetch("/api/push-tokens", {
    method,
    headers: { "content-type": "application/json", ...(owner ? { authorization: `Bearer ${owner.access_token}` } : {}) },
    body: JSON.stringify({ ...input, ...(owner ? { planUpdates: true } : {}) }),
    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(3_000)]) : AbortSignal.timeout(3_000),
  });
  await response.body?.cancel();
  return response.ok;
}

export function reconcilePlanPushAccount(next: PushSession | null): Promise<boolean> {
  session = next;
  return queue(async () => {
    const input = deviceRegistration();
    return !input || await post(input, next && hasPlanPushConsent(next.user.id) ? next : null, undefined, "PATCH");
  });
}

export function saveDevicePushRegistration(
  input: PushTokenInput, optInUserId: string | null = null, signal?: AbortSignal,
): Promise<boolean> {
  const userId = session?.user.id ?? null;
  return queue(async () => {
    if (signal?.aborted || (session?.user.id ?? null) !== userId || (optInUserId !== null && optInUserId !== userId)) return false;
    const storage = safeLocalStorage();
    if (!storage && optInUserId !== null) return false;
    const previous = deviceRegistration();
    if (previous && previous.token !== input.token && !await post(previous, null, signal, "PATCH")) return false;
    if (signal?.aborted || (session?.user.id ?? null) !== userId) return false;
    let remembered = false;
    try {
      if (storage) {
        storage.setItem(DEVICE_KEY, JSON.stringify(input));
        remembered = true;
      }
    } catch {}
    if (optInUserId !== null) {
      if (!remembered || !storage) return false;
      storage.setItem(CONSENT_PREFIX + optInUserId, "1");
    }
    const owner = remembered && hasCurrentPlanPushConsent() ? session : null;
    if (!await post(input, owner, signal)) return false;
    return !signal?.aborted && (session?.user.id ?? null) === userId;
  });
}
