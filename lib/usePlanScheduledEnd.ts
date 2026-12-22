"use client";

import { useCallback, useSyncExternalStore } from "react";

import { planScheduledEndMs } from "@/lib/inviteExpiry";

/**
 * Renders again at the moment that a night's scheduled end passes. Every open
 * screen that reads `planStopsAhead` calls this, so they all change together.
 */
export function usePlanScheduledEnd(startTime: string | null | undefined): boolean {
  const end = startTime ? planScheduledEndMs(startTime) : null;
  const subscribe = useCallback((onChange: () => void) => {
    const left = end === null ? 0 : end - Date.now();
    // A timer can run a moment before the clock agrees, and a browser cannot hold a wait of over 24 days.
    const timer = left > 0 && left < 2 ** 31 - 100 ? window.setTimeout(onChange, left + 100) : undefined;
    // A sleeping phone holds its timers, so the time is read again on return.
    document.addEventListener("visibilitychange", onChange);
    window.addEventListener("pageshow", onChange);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onChange);
      window.removeEventListener("pageshow", onChange);
    };
  }, [end]);
  return useSyncExternalStore(subscribe, () => end !== null && end <= Date.now(), () => false);
}
