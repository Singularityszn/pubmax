import "server-only";

import { createHash } from "node:crypto";

import type { CallerAuthIdentity, CallerAuthVerification } from "@/lib/authServer";

// One answer from Supabase Auth serves a short burst of reads of the same
// token on this server instance. `verifyCallerAuth` in lib/authServer.ts is the
// only caller, and it decides which requests may reuse an answer.
//
// It holds a SHA-256 of the token, never the token, with the verified id, email
// and creation time and the time the question left. Only a verified answer is
// held. A refusal, a ban or a failure is never held, and it removes the answer
// held for that token.
//
// Each instance holds its own answers. A sign-out, ban or deletion that this
// instance did not handle can pass a read here until the held answer is
// CALLER_AUTH_BURST_MS old.

/** A verified answer serves reads for this long after its question left. */
export const CALLER_AUTH_BURST_MS = 2_000;

/** The most tokens one instance holds. The oldest answer leaves first. */
export const CALLER_AUTH_BURST_TOKENS = 500;

type Held = { identity: CallerAuthIdentity; askedAt: number };
type Flight = { answer: Promise<CallerAuthVerification>; askedAt: number };

const held = new Map<string, Held>();
const flights = new Map<string, Flight>();

function tokenKey(token: string): string {
  return createHash("sha256").update(token).digest("base64url");
}

/** The token's own expiry in milliseconds. No other claim is read. */
function tokenExpiry(token: string): number | null {
  const parts = token.split(".");
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const claims: unknown = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    const exp = claims && typeof claims === "object" ? (claims as { exp?: unknown }).exp : null;
    return typeof exp === "number" && Number.isFinite(exp) ? exp * 1000 : null;
  } catch {
    return null;
  }
}

function keep<Value>(entries: Map<string, Value>, key: string, value: Value): void {
  entries.delete(key);
  entries.set(key, value);
  if (entries.size <= CALLER_AUTH_BURST_TOKENS) return;
  const oldest = entries.keys().next();
  if (!oldest.done) entries.delete(oldest.value);
}

function copy(answer: CallerAuthVerification): CallerAuthVerification {
  return answer.status === "verified"
    ? { status: "verified", identity: { ...answer.identity } }
    : { status: answer.status };
}

function settle(key: string, flight: Flight, identity: CallerAuthIdentity | null): void {
  // Only the newest question for a token may be held: an older one can answer
  // late with what was true before a sign-out.
  const newest = flights.get(key) === flight;
  if (newest) flights.delete(key);
  if (!identity) held.delete(key);
  else if (newest) keep(held, key, { identity: { ...identity }, askedAt: flight.askedAt });
}

/**
 * Verify one token. With `reuse`, an answer held for this token, or a question
 * already in flight for it, serves the caller. Without it, `ask` always runs.
 * A token with no readable expiry, or one past it, is never shared or held.
 */
export function verifyTokenInBurst(
  token: string,
  reuse: boolean,
  ask: () => Promise<CallerAuthVerification>,
): Promise<CallerAuthVerification> {
  const now = Date.now();
  const expiry = tokenExpiry(token);
  if (expiry === null || expiry <= now) return ask();
  const key = tokenKey(token);
  if (reuse) {
    const answer = held.get(key);
    if (answer && now - answer.askedAt < CALLER_AUTH_BURST_MS) {
      return Promise.resolve({ status: "verified", identity: { ...answer.identity } });
    }
    const shared = flights.get(key);
    if (shared && now - shared.askedAt < CALLER_AUTH_BURST_MS) return shared.answer.then(copy);
  }
  const flight: Flight = {
    askedAt: now,
    answer: ask().then(
      (answer) => {
        settle(key, flight, answer.status === "verified" ? answer.identity : null);
        return answer;
      },
      (error: unknown) => {
        settle(key, flight, null);
        throw error;
      },
    ),
  };
  keep(flights, key, flight);
  return flight.answer;
}

/**
 * A sign-out or an account deletion handled on this instance. The answers held
 * for that account leave at once, and no question already in flight is shared
 * or held. With no account to name, every held answer leaves.
 */
export function forgetCallerAuth(accountId: string | null): void {
  flights.clear();
  if (!accountId) {
    held.clear();
    return;
  }
  for (const [key, answer] of held) {
    if (answer.identity.id === accountId) held.delete(key);
  }
}
