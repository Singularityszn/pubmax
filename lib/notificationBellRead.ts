// Every page draws its own nav, so moving between pages mounts a new bell. Each
// one used to read the inbox again. The bells share one read here, and a bell
// that mounts soon after a good answer shows that answer instead of reading.
//
// The answer lives in memory only, for one account and handle. A failed or
// aborted read is never held. The bell is the only reader: Activity and every
// other surface read the inbox fresh.

import { authedActionFetch } from "@/lib/authedFetch";
import { readProviderAccountRevision, readProviderAccountSignal } from "@/lib/authProviderRevision";
import { readMapFixOutcomes, type MapFixOutcome } from "@/lib/mapFixOutcomes";
import { ACTIVITY_REFRESH_EVENT } from "@/lib/notifications";
import { discardBody } from "@/lib/responseBody";

const HOLD_MS = 15_000;

/** What the server said. The count is worked out when it is shown, because the seen map fixes are per device. */
export type BellAnswer = Readonly<{ unread: number; invites: number; mapFixes: readonly MapFixOutcome[] }>;

type Held = { key: string; answer: BellAnswer; readAt: number };
type Flight = { key: string; answer: Promise<BellAnswer | null>; controller: AbortController; waiting: number };

let held: Held | null = null;
let flight: Flight | null = null;

function bellKey(userId: string, handle: string): string {
  return `${userId}:${handle}:${readProviderAccountRevision()}`;
}

/** The answer a new bell may show without a read, and how long it stays good. */
export function heldBellAnswer(userId: string, handle: string): { answer: BellAnswer; goodForMs: number } | null {
  if (held?.key !== bellKey(userId, handle)) return null;
  const age = Date.now() - held.readAt;
  return age >= 0 && age < HOLD_MS ? { answer: held.answer, goodForMs: HOLD_MS - age } : null;
}

/** The person came back to the app. The next bell reads, but a read already on its way is fresh. */
function forgetHeld(): void {
  held = null;
}

/** The inbox changed or the account left. A read that started before this is not held and not shared. */
export function dropBellAnswer(): void {
  held = null;
  flight = null;
}

/** Adding the same listener again does nothing, so every read may ask for these. */
function listenForDrops(): void {
  window.addEventListener("focus", forgetHeld);
  document.addEventListener("visibilitychange", forgetHeld);
  window.addEventListener(ACTIVITY_REFRESH_EVENT, dropBellAnswer);
  readProviderAccountSignal().addEventListener("abort", dropBellAnswer, { once: true });
}

/** Wrap a request that clears part of the badge, so no answer from before it lands is held. */
export function clearingBell<T>(change: Promise<T>): Promise<T> {
  dropBellAnswer();
  return change.finally(dropBellAnswer);
}

async function fetchBellAnswer(handle: string, signal: AbortSignal): Promise<BellAnswer | null> {
  const response = await authedActionFetch(`/api/notifications?handle=${encodeURIComponent(handle)}`, { signal }, { requiresIdentity: true });
  if (!response.ok) {
    discardBody(response);
    return null;
  }
  const body = (await response.json()) as { unread?: number; mapFixes?: unknown; mapFixesComplete?: unknown; crewInvitations?: unknown };
  return {
    unread: typeof body.unread === "number" ? body.unread : 0,
    invites: Array.isArray(body.crewInvitations) ? body.crewInvitations.length : 0,
    mapFixes: readMapFixOutcomes(body.mapFixes, body.mapFixesComplete).outcomes,
  };
}

function startFlight(key: string, handle: string): Flight {
  listenForDrops();
  const controller = new AbortController();
  const started: Flight = {
    key,
    controller,
    waiting: 0,
    answer: fetchBellAnswer(handle, controller.signal).then((answer) => {
      if (flight === started && answer) held = { key, answer, readAt: Date.now() };
      return answer;
    }).finally(() => {
      if (flight === started) flight = null;
    }),
  };
  return started;
}

/** Read the inbox for the bell. Null means the server refused, so keep the badge as it is. */
export function readBellAnswer(userId: string, handle: string, signal: AbortSignal): Promise<BellAnswer | null> {
  held = null;
  const key = bellKey(userId, handle);
  if (flight?.key !== key) flight = startFlight(key, handle);
  const joined = flight;
  joined.waiting += 1;
  signal.addEventListener("abort", () => {
    joined.waiting -= 1;
    // A page change unmounts one bell and mounts the next in the same step, so
    // the next bell gets the chance to join before the read is given up.
    queueMicrotask(() => {
      if (joined.waiting > 0) return;
      if (flight === joined) flight = null;
      joined.controller.abort();
    });
  }, { once: true });
  return joined.answer;
}
