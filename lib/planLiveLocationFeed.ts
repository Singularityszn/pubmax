// The one read of who is sharing on a Plan. The map, its dialog and the Plan
// page all draw from the same answer, so nobody can be gone in one place and
// still shown in another, and two open surfaces never ask twice. It lives only
// while something draws it, and nothing is cached.

import { useCallback, useSyncExternalStore } from "react";

import { readProviderAccountSignal } from "@/lib/authProviderRevision";
import { forgetLiveLocationNight } from "@/lib/liveLocationNight";
import { parsePlanLiveLocationView, type PlanLiveLocationView } from "@/lib/planLiveLocation";
import { liveLocationRequest, liveShareSnapshot, reconcileLiveLocationShare, subscribeLiveShare, type LiveLocationSeat } from "@/lib/planLiveLocationShare";
import { PLAN_HTTP_ONLY_SESSION } from "@/lib/planSessionCapability";

const POLL_MS = 15_000;
const READ_DEADLINE_MS = 8_000;

export type LiveLocationFeed = {
  view: PlanLiveLocationView | null;
  /** The last read failed. The view before it may be old. */
  failed: boolean;
  /** False from the moment the page hides until the next answer. */
  fresh: boolean;
  /** Which read gave this view, and when. */
  answer: number;
  at: number;
  /** The night is over, or this is not a seat that may see anyone. */
  gone: boolean;
};
type Entry = { state: LiveLocationFeed; listeners: Set<() => void>; read: () => number; dispose: () => void };

const EMPTY: LiveLocationFeed = { view: null, failed: false, fresh: false, answer: 0, at: 0, gone: false };
const entries = new Map<string, Entry>();
let reads = 0;

function keyOf(seat: LiveLocationSeat): string {
  return `${seat.via}:${seat.planId}:${seat.memberToken || PLAN_HTTP_ONLY_SESSION}`;
}

function open(seat: LiveLocationSeat): Entry {
  const key = keyOf(seat);
  const ownerSignal = readProviderAccountSignal();
  let active: AbortController | null = null;
  let poll: ReturnType<typeof setTimeout> | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let applying = false;
  let disposed = false;
  let status = liveShareSnapshot(seat.planId).status;
  const entry: Entry = { state: EMPTY, listeners: new Set(), read, dispose };
  const set = (next: LiveLocationFeed) => {
    entry.state = next;
    for (const listener of entry.listeners) listener();
  };
  const close = () => {
    forgetLiveLocationNight(seat.planId);
    if (entry.state.view) set({ ...entry.state, view: { ...entry.state.view, live: false, endsAt: null, sharing: false, people: [] }, gone: true });
  };

  function read(): number {
    const answer = ++reads;
    if (disposed) return answer;
    active?.abort();
    active = null;
    clearTimeout(poll);
    poll = setTimeout(read, POLL_MS);
    if (document.visibilityState === "hidden") return answer;
    const request = new AbortController();
    active = request;
    const deadline = setTimeout(() => request.abort(), READ_DEADLINE_MS);
    void (async () => {
      try {
        const response = await liveLocationRequest(seat, "GET", undefined, request.signal);
        const view = response.ok ? parsePlanLiveLocationView(await response.json()) : null;
        if (active !== request || request.signal.aborted) return;
        if (response.status === 404) {
          // Not a seat that may see anyone here.
          set({ ...EMPTY, answer, at: Date.now(), gone: true });
          forgetLiveLocationNight(seat.planId);
          return;
        }
        if (!view) throw new Error("unreadable");
        applying = true;
        try { reconcileLiveLocationShare(seat, view); } finally { applying = false; }
        set({ view, failed: false, fresh: true, answer, at: Date.now(), gone: false });
        clearTimeout(expiry);
        const endsIn = view.live && view.endsAt ? Date.parse(view.endsAt) - Date.now() : 0;
        if (endsIn > 0) expiry = setTimeout(close, endsIn);
        else close();
      } catch {
        if (active === request) set({ ...entry.state, failed: true });
      } finally {
        clearTimeout(deadline);
      }
    })();
    return answer;
  }

  const onVisibility = () => {
    if (document.visibilityState === "hidden") {
      active?.abort();
      active = null;
      set({ ...entry.state, fresh: false });
    } else read();
  };
  const unsubscribeShare = subscribeLiveShare(() => {
    const next = liveShareSnapshot(seat.planId).status;
    if (next === status) return;
    status = next;
    if ((next === "off" || next === "ended") && entry.state.view?.sharing) set({ ...entry.state, view: { ...entry.state.view, sharing: false } });
    if (!applying) read();
  });

  // Runs when nobody draws this any more, or at once when the account changes.
  function dispose(): void {
    if (disposed) return;
    disposed = true;
    active?.abort();
    active = null;
    clearTimeout(poll);
    clearTimeout(expiry);
    unsubscribeShare();
    ownerSignal.removeEventListener("abort", dispose);
    document.removeEventListener("visibilitychange", onVisibility);
    if (entries.get(key) === entry) entries.delete(key);
    set(EMPTY);
  }

  ownerSignal.addEventListener("abort", dispose, { once: true });
  document.addEventListener("visibilitychange", onVisibility);
  entries.set(key, entry);
  queueMicrotask(() => { if (!active) read(); });
  return entry;
}

/** Asks again now. The number names the read, so a caller can wait for its answer or a later one. */
export function refreshLiveLocationFeed(seat: LiveLocationSeat): number {
  return entries.get(keyOf(seat))?.read() ?? 0;
}

/** Null draws nothing and asks nothing. */
export function useLiveLocationFeed(seat: LiveLocationSeat | null): LiveLocationFeed {
  const planId = seat?.planId;
  const via = seat?.via;
  const memberToken = seat?.memberToken;
  const subscribe = useCallback((listener: () => void) => {
    if (!planId || !via) return () => undefined;
    const target = { planId, via, memberToken };
    const entry = entries.get(keyOf(target)) ?? open(target);
    entry.listeners.add(listener);
    return () => {
      entry.listeners.delete(listener);
      if (!entry.listeners.size) entry.dispose();
    };
  }, [planId, via, memberToken]);
  const snapshot = useCallback(
    () => (planId && via ? entries.get(keyOf({ planId, via, memberToken }))?.state : undefined) ?? EMPTY,
    [planId, via, memberToken],
  );
  return useSyncExternalStore(subscribe, snapshot, () => EMPTY);
}
