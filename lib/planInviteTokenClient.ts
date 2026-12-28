// ONE live invite token per Plan, and every share href reads it.
//
// THE DEFECT THIS OWNS (core-loop battle test M04): rotating the invite link
// answered "New link ready. The old one stopped working." while the Send on
// WhatsApp href beside it still carried the retired token, because the rotate
// control kept its own state and each share surface had fetched its own copy at
// mount. The old token is refused by the server, so a host who shared straight
// after rotating sent a dead link and only a reload put it right.
//
// So the token lives here, in the `lib/planSessionCapability.ts` idiom: one
// volatile per-plan value, one window event, and every surface reading it
// through `useSyncExternalStore`. A rotate writes the new token once and every
// href follows in the same frame.
//
// The answer is FOUR-WAY, because "we have not asked yet", "there is no token
// for you" and "we could not read" are three different things to a reader, and
// merging them is how a surface promises a link it cannot produce.

import type { PlanState } from "@/lib/plan";
import { matchesRepeat } from "@/lib/repeatPlanCheck";
import { readSupabaseSessionSignal } from "@/lib/authProviderRevision";
import { isClassicPlanInviteToken } from "@/lib/planCrewInviteUrl";
import { readPlanMember, rereadPlanMember } from "@/lib/planMemberRead";
import { fetchPlanSeat } from "@/lib/planSessionCapability";

type PlanInviteTokenState = "unknown" | "ready" | "missing" | "unavailable";

export type PlanInviteTokenSnapshot = {
  state: PlanInviteTokenState;
  token: string | null;
};

const live = new Map<string, PlanInviteTokenSnapshot>();
type InviteRead = PlanInviteTokenSnapshot & { night?: PlanState };
const inFlight = new Map<string, Promise<InviteRead | null>>();
/** Plans whose link was rotated since the page read them. Their next token read asks again. */
const rotated = new Set<string>();

let watchedViewer: AbortSignal | undefined;

function watchViewer() {
  const viewer = readSupabaseSessionSignal();
  if (watchedViewer === viewer) return;
  watchedViewer = viewer;
  viewer.addEventListener("abort", () => {
    for (const id of new Set([...live.keys(), ...inFlight.keys()])) clearPlanInviteToken(id);
  }, { once: true });
}

const UNKNOWN: PlanInviteTokenSnapshot = { state: "unknown", token: null };

export function planInviteTokenEvent(planId: string): string {
  return `pubmax-plan-invite-token:${planId}`;
}

/** Stable string snapshot for `useSyncExternalStore`. */
export function readPlanInviteTokenSnapshot(planId: string): string {
  const held = live.get(planId);
  return held ? `${held.state}|${held.token ?? ""}` : "unknown|";
}

export function parsePlanInviteTokenSnapshot(snapshot: string): PlanInviteTokenSnapshot {
  const separator = snapshot.indexOf("|");
  if (separator < 0) return UNKNOWN;
  const state = snapshot.slice(0, separator);
  const token = snapshot.slice(separator + 1);
  if (state === "ready") return token ? { state: "ready", token } : UNKNOWN;
  if (state === "missing" || state === "unavailable") return { state, token: null };
  return UNKNOWN;
}

function publish(planId: string, snapshot: PlanInviteTokenSnapshot): void {
  watchViewer();
  live.set(planId, snapshot);
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(planInviteTokenEvent(planId)));
}

/**
 * Record the token a rotate just minted. This is the whole of M04's fix: the
 * one write every share href is watching.
 */
export function writePlanInviteToken(planId: string, token: string | null): void {
  inFlight.delete(planId);
  publish(planId, token ? { state: "ready", token } : { state: "missing", token: null });
}

/** Forget one Plan's token, so a surface asks again rather than sharing a stale one. */
export function clearPlanInviteToken(planId: string): void {
  live.delete(planId);
  inFlight.delete(planId);
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(planInviteTokenEvent(planId)));
}

type Rotation =
  | { state: "rotated"; token: string }
  | { state: "refused"; response: Response; body: unknown }
  | { state: "unconfirmed" };

async function requestRotation(planId: string, memberToken?: string): Promise<Rotation> {
  try {
    const response = await fetchPlanSeat(`/api/plans/${planId}/invite-rotate`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ memberToken }), signal: AbortSignal.timeout(15_000),
    });
    const body = await response.json().catch(() => null) as { inviteToken?: unknown } | null;
    if (response.ok && isClassicPlanInviteToken(body?.inviteToken)) {
      return { state: "rotated", token: body.inviteToken };
    }
    if (response.status >= 400 && response.status < 500 && response.status !== 408) {
      return { state: "refused", response, body };
    }
  } catch {
    // The server may already have retired the old link. Never repeat the write.
  }
  return { state: "unconfirmed" };
}

/** Other tabs get a signal, never the invite. Each asks under its own seat. */
export function watchInviteRotations(planId: string, onChange: () => void) {
  const name = planInviteTokenEvent(planId);
  const localChange = name + ":replaced";
  let channel: BroadcastChannel | undefined;
  let version = 0;
  let closed = false;
  function invalidate() {
    if (closed) return;
    version++;
    rotated.add(planId);
    clearPlanInviteToken(planId);
    onChange();
  }
  const storageChanged = (event: StorageEvent) => {
    if (event.key === name && event.newValue === "rotated") invalidate();
  };
  const resumed = (event: PageTransitionEvent) => {
    if (event.persisted) invalidate();
  };
  window.addEventListener("storage", storageChanged);
  window.addEventListener(localChange, invalidate);
  window.addEventListener("pageshow", resumed);
  try {
    channel = new window.BroadcastChannel(name);
    channel.onmessage = (event) => {
      if (event.data === "rotated") invalidate();
    };
  } catch {
    // Some webviews only support storage events.
  }
  return {
    capture() {
      const started = version;
      return () => !closed && started === version;
    },
    async rotate(memberToken?: string) {
      const viewer = readSupabaseSessionSignal();
      const answer = await requestRotation(planId, memberToken);
      // The server may have rotated for the previous viewer, but its token is not this viewer's to hold.
      const result: Rotation = viewer.aborted ? { state: "unconfirmed" } : answer;
      if (result.state === "refused") return result;
      rotated.add(planId);
      if (closed || result.state === "unconfirmed") {
        // The issuing tab also needs a fresh read when it missed the response.
        clearPlanInviteToken(planId);
        window.dispatchEvent(new Event(localChange));
      }
      try {
        if (channel) {
          channel.postMessage("rotated");
        } else {
          localStorage.setItem(name, "rotated");
          localStorage.removeItem(name);
        }
      } catch {
        // A browser can disable both channels. This tab's rotation still stands.
      }
      return result;
    },
    close() {
      closed = true;
      window.removeEventListener("pageshow", resumed);
      window.removeEventListener(localChange, invalidate);
      window.removeEventListener("storage", storageChanged);
      channel?.close();
      channel = undefined;
    },
  };
}

async function readInvite(planId: string, fresh: boolean): Promise<InviteRead> {
  const result = await (fresh ? rereadPlanMember(planId) : readPlanMember(planId));
  if (result.state !== "received") return { state: "unavailable", token: null };
  const body = result.body as (PlanState & { inviteToken?: unknown }) | null;
  const token = body?.inviteToken;
  return body && typeof token === "string" && token
    ? { state: "ready", token, night: body }
    : { state: "missing", token: null };
}

/**
 * Read this Plan's invite token from the capability-gated projection.
 *
 * Concurrent callers share one request, so several share surfaces on one page
 * cost one read between them.
 */
function refreshInvite(planId: string, fresh = true): Promise<InviteRead | null> {
  watchViewer();
  const pending = inFlight.get(planId);
  if (pending) return pending;
  if (fresh) rotated.delete(planId);
  const request = readInvite(planId, fresh).then((result) => {
    // A departure or rotation retires the read, even if the response arrives later.
    if (inFlight.get(planId) !== request) return null;
    publish(planId, { state: result.state, token: result.token });
    return result;
  }).finally(() => {
    if (inFlight.get(planId) === request) inFlight.delete(planId);
  });
  inFlight.set(planId, request);
  return request;
}

// A subscriber can replace the link while publish notifies the share controls.
function stillCurrent(planId: string, read: InviteRead | null): read is InviteRead & { token: string } {
  return !!read?.token && live.get(planId)?.token === read.token;
}

export async function refreshPlanInviteToken(planId: string, fresh = true): Promise<string | null> {
  const read = await refreshInvite(planId, fresh);
  return stillCurrent(planId, read) ? read.token : null;
}

export async function refreshRepeatInvite(planId: string, expected: { venueIds: string[]; startTime: string }) {
  const read = await refreshInvite(planId);
  const night = read?.night;
  if (!stillCurrent(planId, read) || !night || !matchesRepeat(night, planId, expected)) return null;
  return { token: read.token, night };
}

/**
 * The held token when there is one, else one shared read.
 *
 * A read we could not RUN is not an answer about this Plan, so `unavailable` is
 * re-asked exactly as `unknown` is: one network blip may not downgrade the
 * host's share tools to a bare `/plan/{id}` link for the life of a page they
 * never reload. `ready` and `missing` are answers and are held.
 */
export function ensurePlanInviteToken(planId: string): Promise<string | null> {
  const held = live.get(planId);
  if (held && held.state !== "unknown" && held.state !== "unavailable") {
    return Promise.resolve(held.token);
  }
  // The page's own read carries the token, unless the link was rotated after it.
  return refreshPlanInviteToken(planId, rotated.has(planId));
}
