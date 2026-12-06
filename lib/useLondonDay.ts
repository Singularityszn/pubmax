import { useSyncExternalStore } from "react";

import { LONDON_DAY_MS, londonDayKey, londonMsSinceMidnight } from "@/lib/londonHour";

/** Calls `onChange` now, at each London midnight, and when the page comes back. */
export function subscribeLondonDay(onChange: () => void): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const refresh = () => {
    clearTimeout(timer);
    onChange();
    const now = new Date();
    const nextUtcMidnight = new Date(Date.parse(`${londonDayKey(now)}T00:00:00Z`) + LONDON_DAY_MS);
    const nextLondonMidnight = nextUtcMidnight.getTime() - londonMsSinceMidnight(nextUtcMidnight);
    timer = setTimeout(refresh, nextLondonMidnight - now.getTime());
  };
  refresh();
  document.addEventListener("visibilitychange", refresh);
  window.addEventListener("pageshow", refresh);
  return () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", refresh);
    window.removeEventListener("pageshow", refresh);
  };
}

const readDay = () => londonDayKey(new Date());
const serverDay = () => null;

/** Today's London calendar day ("2026-12-06"), or null before hydration. */
export function useLondonDay(): string | null {
  return useSyncExternalStore(subscribeLondonDay, readDay, serverDay);
}
