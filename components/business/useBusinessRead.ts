"use client";

import { useCallback, useEffect, useState } from "react";

import { moment } from "@/components/business/moment";
import { authedActionFetch } from "@/lib/authedFetch";
import { discardBody } from "@/lib/responseBody";

export type BusinessRead<T> = {
  /** The last answer, kept on screen while a later read fails. */
  data: T | null;
  /** When the last read ended. Zero before the first. Each read that ends gives a later time, also two in one millisecond. */
  at: number;
  /** The `moment` the read that gave `data` was asked for. Zero before the first. A change saved before it is in `data`. */
  began: number;
  failed: boolean;
  /** Read again now. */
  refresh: () => void;
  /** Show a saved change at once. The next read replaces it. */
  change: (next: (data: T) => T) => void;
};

/**
 * Read a business figure, then read it again on a timer while the window is on screen, or also behind others.
 * While `paused` nothing is read, and the read starts again at once when the pause ends.
 */
export function useBusinessRead<T>(path: string, everyMs: number | null, behindOthers = false, paused = false): BusinessRead<T> {
  const [state, setState] = useState<{ path: string; data: T | null; at: number; began: number; failed: boolean }>({ path, data: null, at: 0, began: 0, failed: false });
  const [turn, setTurn] = useState(0);
  const refresh = useCallback(() => setTurn((current) => current + 1), []);
  const change = useCallback((next: (data: T) => T) =>
    setState((held) => (held.data === null ? held : { ...held, data: next(held.data) })), []);

  useEffect(() => {
    if (paused) return;
    const controller = new AbortController();
    // Two reads can be out at once: the timer's and the one for a page that shows again. The answer of the read that
    // was asked for later is the newer one, whichever lands first, so an answer from before it is dropped.
    let shown = 0;
    const read = async () => {
      const began = moment();
      let data: T | null = null;
      try {
        const response = await authedActionFetch(path, { signal: controller.signal }, { requiresIdentity: true });
        if (response.ok) data = await response.json() as T;
        else discardBody(response);
      } catch {
        // The state below says so. The next turn tries again.
      }
      if (controller.signal.aborted || began < shown) return;
      shown = began;
      setState((held) => ({
        path, data: data ?? (held.path === path ? held.data : null), at: Math.max(Date.now(), held.at + 1),
        began: data !== null ? began : held.path === path ? held.began : 0, failed: data === null,
      }));
    };
    void read();
    const onShow = () => { if (!document.hidden) void read(); };
    const timer = everyMs === null ? null : window.setInterval(behindOthers ? () => void read() : onShow, everyMs);
    if (everyMs !== null) document.addEventListener("visibilitychange", onShow);
    return () => {
      controller.abort();
      if (timer !== null) window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [path, everyMs, behindOthers, paused, turn]);

  const current = state.path === path;
  return { data: current ? state.data : null, at: state.at, began: current ? state.began : 0, failed: current && state.failed, refresh, change };
}
