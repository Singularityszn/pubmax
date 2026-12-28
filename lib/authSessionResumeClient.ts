// Browser helpers for /api/auth/session. The resume-cookie contract lives in
// docs/rules/app-auth-and-account-routes.md. Refresh admission and retries
// belong to lib/authResumePersistence.ts.

import type { MagicLinkResult } from "@/lib/passwordlessAuth";
import { browserHoldsSession, browserHoldsSignIn } from "@/lib/browserSessionStore";
import { liftSignOutMark, signOutUnconfirmed } from "@/lib/signOutMark";

const ENDPOINT = "/api/auth/session";
const REQUEST_TIMEOUT_MS = 8_000;

type FetchLike = typeof fetch;

export type ResumeHint = { maskedEmail: string | null };

export type ResumeHintReadOutcome =
  | { status: "present"; hint: ResumeHint }
  | { status: "absent" }
  | { status: "unavailable" };

export type RedeemResult =
  | { status: "restored"; session: { access_token: string; refresh_token: string } }
  | { status: "expired"; maskedEmail: string | null }
  | { status: "none" }
  | { status: "banned"; message: string }
  | { status: "unavailable" };

function timeoutSignal(): AbortSignal | undefined {
  try {
    return AbortSignal.timeout(REQUEST_TIMEOUT_MS);
  } catch {
    return undefined;
  }
}

let pageTurn: Promise<unknown> = Promise.resolve();

/**
 * Requests that change the sign-in cookies take turns, across every tab. A
 * browser applies cookie changes in the order that the answers arrive, so a
 * late DELETE could otherwise remove the cookies of a newer sign-in.
 */
async function inCookieTurn<T>(run: () => Promise<T>): Promise<T> {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (locks) return locks.request("pubmax-sign-in-cookies", { signal: timeoutSignal() }, run);
  // Without Web Locks the order holds inside this page only.
  const turn = pageTurn.then(run);
  pageTurn = turn.catch(() => undefined);
  return turn;
}

/** Cheap boot probe: is there a resume cookie on this device at all? */
export async function fetchResumeHint(
  fetchImpl: FetchLike = fetch,
): Promise<ResumeHintReadOutcome> {
  if (signOutUnconfirmed()) return { status: "absent" };
  try {
    const response = await fetchImpl(ENDPOINT, {
      cache: "no-store",
      signal: timeoutSignal(),
    });
    if (!response.ok) return { status: "unavailable" };
    const body = (await response.json()) as { hint?: unknown };
    if (body.hint === null) return { status: "absent" };
    if (
      !body.hint ||
      typeof body.hint !== "object" ||
      Array.isArray(body.hint)
    ) {
      return { status: "unavailable" };
    }
    if (!Object.prototype.hasOwnProperty.call(body.hint, "maskedEmail")) {
      return { status: "unavailable" };
    }
    const masked = (body.hint as { maskedEmail: unknown }).maskedEmail;
    if (masked !== null && typeof masked !== "string") {
      return { status: "unavailable" };
    }
    return {
      status: "present",
      hint: { maskedEmail: masked },
    };
  } catch {
    return { status: "unavailable" };
  }
}

/**
 * "ended": a sign-out ended this sign-in before the save could leave.
 * "limited": the hourly limit refused the save (app/api/auth/session/route.ts), so a
 * retry in seconds is almost always refused too. A shorter limit stays "unavailable".
 */
export type PersistResumeOutcome = "stored" | "ended" | "unauthenticated" | "banned" | "limited" | "unavailable";

/**
 * Store the session's refresh token in the durable HttpOnly cookie.
 *
 * A refused write leaves any existing cookie unchanged. The caller needs the
 * outcome to distinguish stale credentials, a confirmed ban, and transient failures.
 *
 * A save can wait for its turn while another tab signs out, so the question
 * whether its sign-in has ended is asked in the turn, directly before the
 * request. Where the page cannot read the held session, only a save that began
 * after the unconfirmed sign-out may leave.
 */
export async function persistSessionForResume(
  session: { access_token: string; refresh_token: string },
  fetchImpl: FetchLike = fetch,
  afterSignOut: boolean = signOutUnconfirmed(),
): Promise<PersistResumeOutcome> {
  const current = () => browserHoldsSignIn(session.access_token) ?? (afterSignOut || !signOutUnconfirmed());
  try {
    const response = await inCookieTurn(async () => {
      if (!current()) return null;
      const answer = await fetchImpl(ENDPOINT, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          action: "persist",
          refreshToken: session.refresh_token,
        }),
        // Sign-in often navigates immediately (handle-claim redirect); keepalive
        // lets the cookie write outlive the page that started it.
        keepalive: true,
        signal: timeoutSignal(),
      });
      if (answer.ok && current()) liftSignOutMark();
      return answer;
    });
    if (!response) return "ended";
    if (response.ok) return "stored";
    if (response.status === 403 || response.status === 429) {
      const body: unknown = await response.json().catch(() => null);
      const answer: { code?: unknown; details?: unknown } = body && typeof body === "object" ? body : {};
      if (response.status === 403 && answer.code === "ACCOUNT_BANNED") return "banned";
      const details: { window?: unknown } = answer.details && typeof answer.details === "object" ? answer.details : {};
      if (response.status === 429 && details.window === "hour") return "limited";
    }
    return response.status === 401 ? "unauthenticated" : "unavailable";
  } catch {
    // The persistence coordinator owns retries.
    return "unavailable";
  }
}

// The cookie only changes when the refresh token does, and its window
// only needs extending now and then. Persisting on every page load spent one
// write of /api/auth/session's 60-per-hour budget per IP per load, so a shared
// pub or office address ran out and its sign-ins stopped being durable.
// v2: sessions persisted under v1 hold no pubmax_session_read credential, so
// they must re-persist once to mint it (#3114). The v1 marker is left in place;
// an unknown key reads as not persisted either way.
const PERSISTED_KEY = "pubmax:resume-persisted:v2";

/** Re-extend the cookie's window at most this often when the token is unchanged. */
export const RESUME_REEXTEND_MS = 12 * 60 * 60 * 1000;

// A short fingerprint, so the marker never holds the token itself.
function tokenFingerprint(refreshToken: string): string {
  let hash = 5381;
  for (let index = 0; index < refreshToken.length; index += 1) {
    hash = ((hash * 33) ^ refreshToken.charCodeAt(index)) >>> 0;
  }
  return `${refreshToken.length}:${hash.toString(36)}`;
}

/**
 * Is the cookie already holding this exact session's token, written recently?
 * A new sign-in or a rotated token is never "already persisted", so those still
 * write at once. Unreadable storage answers no, and the write goes ahead. An
 * unconfirmed sign-out answers no too, because the cookies speak for nobody.
 */
export function resumeAlreadyPersisted(
  storage: Pick<Storage, "getItem"> | null,
  session: { user: { id: string }; refresh_token: string },
  now: number = Date.now(),
): boolean {
  if (!storage || signOutUnconfirmed()) return false;
  try {
    const raw = storage.getItem(PERSISTED_KEY);
    if (!raw) return false;
    const marker = JSON.parse(raw) as { userId?: unknown; token?: unknown; at?: unknown };
    return (
      marker.userId === session.user.id &&
      marker.token === tokenFingerprint(session.refresh_token) &&
      typeof marker.at === "number" &&
      now - marker.at >= 0 &&
      now - marker.at < RESUME_REEXTEND_MS
    );
  } catch {
    return false;
  }
}

/**
 * The account the device's cookies were last saved for, or null after a clear.
 * The read credential names the same account, because both cookies travel together.
 */
export function readResumePersistedAccount(storage: Pick<Storage, "getItem"> | null): string | null {
  if (!storage || signOutUnconfirmed()) return null;
  try {
    const raw = storage.getItem(PERSISTED_KEY);
    const userId = raw ? (JSON.parse(raw) as { userId?: unknown }).userId : null;
    return typeof userId === "string" ? userId : null;
  } catch {
    return null;
  }
}

/** Remember that the cookie now holds this session's token. */
export function markResumePersisted(
  storage: Pick<Storage, "setItem"> | null,
  session: { user: { id: string }; refresh_token: string },
  now: number = Date.now(),
): void {
  if (!storage) return;
  try {
    storage.setItem(
      PERSISTED_KEY,
      JSON.stringify({
        userId: session.user.id,
        token: tokenFingerprint(session.refresh_token),
        at: now,
      }),
    );
  } catch {
    // Without the marker the next load simply writes again.
  }
}

/**
 * Exchange the durable cookie for a fresh session after storage loss. A sign-out
 * wins over this, also one that another tab makes before the answer arrives.
 */
export async function redeemPersistedSession(
  fetchImpl: FetchLike = fetch,
): Promise<RedeemResult> {
  try {
    return await inCookieTurn(async () => {
      if (signOutUnconfirmed()) return { status: "none" };
      const result = await requestRedeem(fetchImpl);
      return signOutUnconfirmed() ? { status: "none" } : result;
    });
  } catch {
    return { status: "unavailable" };
  }
}

async function requestRedeem(fetchImpl: FetchLike): Promise<RedeemResult> {
  try {
    const response = await fetchImpl(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "redeem" }),
      signal: timeoutSignal(),
    });
    if (!response.ok) return { status: "unavailable" };
    const body = (await response.json()) as Record<string, unknown>;
    if (body.status === "restored" && typeof body.session === "object" && body.session) {
      const session = body.session as Record<string, unknown>;
      if (
        typeof session.access_token === "string" &&
        typeof session.refresh_token === "string"
      ) {
        return {
          status: "restored",
          session: {
            access_token: session.access_token,
            refresh_token: session.refresh_token,
          },
        };
      }
      return { status: "unavailable" };
    }
    if (body.status === "expired") {
      return {
        status: "expired",
        maskedEmail:
          typeof body.maskedEmail === "string" ? body.maskedEmail : null,
      };
    }
    if (body.status === "banned" && typeof body.message === "string") {
      return { status: "banned", message: body.message };
    }
    if (body.status === "none") return { status: "none" };
    return { status: "unavailable" };
  } catch {
    return { status: "unavailable" };
  }
}

/** Ask the server to email a sign-in link to the cookie's saved address. */
export async function requestResumeLink(
  callbackUrl: string,
  fetchImpl: FetchLike = fetch,
  native?: { codeChallenge: string },
): Promise<MagicLinkResult> {
  try {
    const response = await fetchImpl(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action: "resume", callbackUrl, ...(native ? { codeChallenge: native.codeChallenge } : {}) }),
      signal: timeoutSignal(),
    });
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (response.ok && body.status === "sent" && typeof body.message === "string") {
      return { status: "sent", message: body.message };
    }
    const message =
      typeof body.error === "string"
        ? body.error
        : "We could not send a sign-in link right now. Try again shortly.";
    return {
      status: response.status === 429 ? "rate_limited" : "error",
      message,
    };
  } catch {
    return {
      status: "error",
      message: "We could not send a sign-in link right now. Try again shortly.",
    };
  }
}

/**
 * Remove the durable cookie. A sign-out waits for its turn too. When its mark is
 * gone by then and somebody is signed in, that new sign-in owns the cookies.
 */
export async function clearPersistedSession(
  fetchImpl: FetchLike = fetch,
  signedOut: boolean = signOutUnconfirmed(),
): Promise<boolean> {
  try {
    return await inCookieTurn(async () =>
      signedOut && !signOutUnconfirmed() && browserHoldsSession() !== false ? true : requestClear(fetchImpl));
  } catch {
    return false;
  }
}

async function requestClear(fetchImpl: FetchLike): Promise<boolean> {
  try {
    const response = await fetchImpl(ENDPOINT, { method: "DELETE", signal: timeoutSignal() });
    if (!response.ok) return false;
    try {
      window.localStorage.removeItem(PERSISTED_KEY);
    } catch {
      // Without storage the next save simply writes again.
    }
    return true;
  } catch {
    // After a sign-out the mark stays, so the page asks again.
    return false;
  }
}
