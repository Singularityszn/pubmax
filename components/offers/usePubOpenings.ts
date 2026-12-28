"use client";

import { useCallback, useSyncExternalStore } from "react";
import type { PubOpening } from "@/lib/pubOpenings";

type Read = { slots: PubOpening[] | null; now: number };
type Listener = () => void;

// The endpoint returns the same public list for every filter on a given day.
const days = new Map<string, ReturnType<typeof openDay>>();

function openDay(date: string) {
  const listeners = new Set<Listener>();
  let read: Read | undefined;
  let request: AbortController | undefined;
  let refreshTimer: ReturnType<typeof setTimeout>;
  let expiryTimer: ReturnType<typeof setTimeout>;

  function publish(next: Read | undefined) {
    read = next;
    for (const notify of listeners) notify();
  }

  // A slow refresh must never extend a pub's availability.
  function show(slots: PubOpening[] | null) {
    clearTimeout(expiryTimer);
    const now = Date.now();
    const fresh = slots?.filter(slot => slot.expiresAt > now) ?? null;
    if (fresh?.length) {
      const expires = Math.min(...fresh.map(slot => slot.expiresAt));
      expiryTimer = setTimeout(() => show(fresh), expires - now);
    }
    publish({ slots: fresh, now });
  }

  async function refresh() {
    if (document.hidden) return;
    const current = new AbortController();
    request = current;
    let slots: PubOpening[] | null = null;
    try {
      const response = await fetch(`/api/operator-facts?openings=${date}`, { signal: current.signal, cache: "no-store" });
      const data = await response.json();
      if (response.ok && data.status === "ready" && Array.isArray(data.slots)) slots = data.slots;
    } catch { /* A failed check cannot confirm an opening. */ }
    if (current.signal.aborted) return;
    refreshTimer = setTimeout(refresh, 60_000);
    show(slots);
  }

  function stop() {
    request?.abort();
    clearTimeout(refreshTimer);
    clearTimeout(expiryTimer);
  }

  function visibilityChanged() {
    stop();
    publish(undefined);
    if (!document.hidden) void refresh();
  }

  document.addEventListener("visibilitychange", visibilityChanged);
  void refresh();
  return {
    snapshot: () => read,
    subscribe(notify: Listener) {
      listeners.add(notify);
      return () => {
        listeners.delete(notify);
        if (listeners.size) return;
        stop();
        document.removeEventListener("visibilitychange", visibilityChanged);
        days.delete(date);
      };
    },
  };
}

export function usePubOpenings(date: string) {
  const subscribe = useCallback((notify: Listener) => {
    let day = days.get(date);
    if (!day) {
      day = openDay(date);
      days.set(date, day);
    }
    return day.subscribe(notify);
  }, [date]);
  return useSyncExternalStore(subscribe, () => days.get(date)?.snapshot(), () => undefined);
}
