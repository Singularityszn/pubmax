// Push-token registration for the Capacitor shell and installed web app
// (lib/nativePush.ts / lib/webPush.ts).
//
//   POST   { token, platform }  →  { ok: true }
//   PATCH  { token, platform, sequence, expectedUserId }  →  { ok: true }
//   DELETE { token }            →  { ok: true }  (withdraw / unsubscribe)
//
// Public registration remains identity-free. A Plan opt-in carries a verified
// account and an ordered device write, separate from public consent.
// Abuse boundary is DUAL: a
// per-IP durable rate limit (a device registers once per boot, so 10/hour is
// generous) plus a global route-wide backstop, because the per-IP key is
// derived from spoofable forwarding headers. Errors use the flat public envelope
// (lib/apiError.ts). Validation and storage live in lib/pushTokenStore.ts
// (memory + Supabase dual backend). Sending lives in lib/pushSender.ts, which
// reads the tokens stored here; native delivery needs an APNs key
// (docs/CAPACITOR_WRAP.md).

import { callerUserId } from "@/lib/authServer";
import { messageNotificationSessionId } from "@/lib/messageNotifications.server";
import { messageNotificationStore } from "@/lib/messageNotificationStore";
import { publicApiError } from "@/lib/apiError";
import { jsonNoStore } from "@/lib/apiResponses";
import { boundedJson, RequestBodyTooLargeError, requireJsonObject } from "@/lib/boundedRequest.server";
import { isLimited } from "@/lib/pintDrops";
import { pushTokenStore, validatePushToken } from "@/lib/pushTokenStore";
import { assertServerEnv } from "@/lib/serverEnv";
import { clientIp, hashIp } from "@/lib/supabase";

assertServerEnv();

const RATE_LIMIT_MAX = 10;
// Global backstop across ALL callers: clientIp() trusts forwarding headers,
// which an attacker can rotate per-request wherever the edge doesn't overwrite
// them — fresh per-IP keys every time. The route-wide ceiling makes rotation
// pointless: total writes stay bounded regardless of key churn. 300/hour is
// generous for a launch-day burst of real devices (each registers once per
// boot) while capping abuse at ~7k rows/day worst case.
const GLOBAL_RATE_LIMIT_MAX = 300;
const GLOBAL_LIMITER_KEY = "push-tokens:global";
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour

export async function GET(request: Request): Promise<Response> {
  const userId = await callerUserId(request);
  if (!userId || !messageNotificationSessionId(request, userId)) return publicApiError("Sign in to manage Plan alerts.", "UNAUTHENTICATED", 401);
  try {
    const store = messageNotificationStore();
    const [off, targets] = await Promise.all([store.planAlertsOff(userId), store.followerTargets(userId)]);
    return jsonNoStore({ off, messageEnabled: targets.length > 0 });
  } catch {
    return publicApiError("Could not load Plan alerts.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}

export async function POST(request: Request): Promise<Response> {
  const addressKey = `push-tokens-admission:${hashIp(clientIp(request))}`;
  if (await isLimited(addressKey, addressKey, 120, 60_000)) {
    return publicApiError("Too many registrations, slow down.", "RATE_LIMITED", 429, { retryable: true });
  }
  let body: Record<string, unknown>;
  try {
    body = requireJsonObject(await boundedJson(request));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }

  const validation = validatePushToken(body);
  if (!validation.ok) {
    return publicApiError(validation.error, "INVALID_REQUEST", 400);
  }

  const limiterKey = `push-tokens:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS)) {
    return publicApiError("Too many registrations, slow down.", "RATE_LIMITED", 429, { retryable: true });
  }

  // Second boundary: the global ceiling (see GLOBAL_RATE_LIMIT_MAX above).
  // Checked after the per-IP budget so one noisy client trips its own limit
  // before it can eat into everyone else's.
  if (await isLimited(GLOBAL_LIMITER_KEY, GLOBAL_LIMITER_KEY, GLOBAL_RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS)) {
    return publicApiError("Too many registrations, slow down.", "RATE_LIMITED", 429, {
      retryable: true,
    });
  }

  let owner: { userId: string; sessionId: string; sequence: number; generation: number } | null = null;
  if (body.planUpdates === true) {
    const userId = await callerUserId(request);
    const sessionId = userId ? messageNotificationSessionId(request, userId) : null;
    if (!userId || !sessionId) return publicApiError("Sign in to enable Plan alerts.", "UNAUTHENTICATED", 401);
    if (!Number.isSafeInteger(body.sequence) || (body.sequence as number) < 1 || !Number.isSafeInteger(body.generation) || (body.generation as number) < 0) return publicApiError("Invalid request.", "INVALID_REQUEST", 400);
    owner = { userId, sessionId, sequence: body.sequence as number, generation: body.generation as number };
  }
  try {
    if (owner) {
      const result = await pushTokenStore().writePlanOwner(validation.input, owner.userId, owner.sequence, owner.sessionId, undefined, owner.generation);
      if (!result.applied) return publicApiError("Device ownership changed. Sign in again.", "CONFLICT", 409);
      if (body.optIn === true) await messageNotificationStore().setPlanAlertsOff(owner.userId, false);
      return jsonNoStore({ ok: true, generation: result.generation }, { status: 200 });
    } else await pushTokenStore().save(validation.input);
  } catch {
    // Registration is best-effort on the client; a storage hiccup should read
    // as retry-later, not a broken app boot.
    return publicApiError("Could not save the token. Try again.", "STORE_UNAVAILABLE", 503, {
      retryable: true,
    });
  }
  return jsonNoStore({ ok: true }, { status: 200 });
}

/** Remove a stored subscription the browser has withdrawn. Idempotent. */
export async function DELETE(request: Request): Promise<Response> {
  const addressKey = `push-tokens-delete-admission:${hashIp(clientIp(request))}`;
  if (await isLimited(addressKey, addressKey, 120, 60_000)) {
    return publicApiError("Too many registrations, slow down.", "RATE_LIMITED", 429, { retryable: true });
  }
  let body: Record<string, unknown>;
  try {
    body = requireJsonObject(await boundedJson(request));
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
    return publicApiError("Malformed request body.", "MALFORMED_REQUEST", 400);
  }

  const token = typeof body.token === "string" ? body.token.trim() : "";
  if (!token) {
    return publicApiError("Device token is missing.", "INVALID_REQUEST", 400);
  }

  const limiterKey = `push-tokens:delete:${hashIp(clientIp(request))}`;
  if (await isLimited(limiterKey, limiterKey, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS)) {
    return publicApiError("Too many registrations, slow down.", "RATE_LIMITED", 429, { retryable: true });
  }

  try {
    await pushTokenStore().delete(token);
  } catch {
    return publicApiError("Could not remove the token. Try again.", "STORE_UNAVAILABLE", 503, {
      retryable: true,
    });
  }
  return jsonNoStore({ ok: true }, { status: 200 });
}

/** Remove Plan ownership without changing public subscriptions. */
export async function PATCH(request: Request): Promise<Response> {
  const addressKey = `push-tokens-owner:${hashIp(clientIp(request))}`;
  if (await isLimited(addressKey, addressKey, 120, 60_000)) return publicApiError("Too many requests.", "RATE_LIMITED", 429);
  try {
    const body = await boundedJson(request) as Record<string, unknown>;
    if (body.optOut === true && body.token === undefined) {
      const userId = await callerUserId(request);
      if (!userId || !messageNotificationSessionId(request, userId)) return publicApiError("Sign in to manage Plan alerts.", "UNAUTHENTICATED", 401);
      await messageNotificationStore().setPlanAlertsOff(userId, true);
      return jsonNoStore({ ok: true });
    }
    const validation = validatePushToken(body);
    if (!validation.ok || !Number.isSafeInteger(body.sequence) || (body.sequence as number) < 1 || typeof body.expectedUserId !== "string" || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.expectedUserId) || typeof body.expectedSessionId !== "string" || !/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.expectedSessionId)) return publicApiError("Invalid request.", "INVALID_REQUEST", 400);
    const userId = await callerUserId(request);
    const sessionId = userId ? messageNotificationSessionId(request, userId) : null;
    if (!userId || !sessionId) return publicApiError("Sign in to manage Plan alerts.", "UNAUTHENTICATED", 401);
    // Only the person's own turn-off records an opt-out. Sign-out and account
    // switches detach the device without one. Record it first, so a failed
    // write leaves Plan alerts on rather than message-bound phones unblocked.
    if (body.optOut === true && body.expectedUserId === userId) await messageNotificationStore().setPlanAlertsOff(userId, true);
    const result = await pushTokenStore().writePlanOwner(validation.input, null, body.sequence as number, undefined, body.expectedUserId as string, undefined, body.expectedSessionId as string, userId, sessionId);
    if (!result.applied) return publicApiError("Device ownership changed. Try again.", "CONFLICT", 409);
    return jsonNoStore({ ok: true, generation: result.generation });
  } catch (error) {
    if (error instanceof RequestBodyTooLargeError) return publicApiError("Request body is too large.", "PAYLOAD_TOO_LARGE", 413);
    return publicApiError("Could not update Plan alerts.", "STORE_UNAVAILABLE", 503, { retryable: true });
  }
}
