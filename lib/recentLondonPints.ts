import type { NearMeAnswer } from "@/lib/nearMeAnswer";
import { NEAR_ME_LOCATION_OPTIONS } from "@/lib/nearMeLocation";

export type RecentLondonPints = { ranked: NearMeAnswer; savingLine: string | null; locatedAt: number };

// Only the ranked pub results survive a client-side return to Home.
let recent: RecentLondonPints | null = null;
let expiry: ReturnType<typeof setTimeout> | undefined;
const maxAge = NEAR_ME_LOCATION_OPTIONS.maximumAge ?? 0;
const listeners = new Set<() => void>();

export function subscribeRecentLondonPints(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function clearRecentLondonPints() {
  clearTimeout(expiry);
  if (!recent) return;
  recent = null;
  for (const listener of listeners) listener();
}

export function rememberLondonPints(ranked: NearMeAnswer, savingLine: string | null, timestamp: number) {
  const now = Date.now();
  const locatedAt = Math.min(now, timestamp);
  const remaining = locatedAt + maxAge - now;
  if (!Number.isFinite(remaining) || remaining <= 0) {
    clearRecentLondonPints();
    return;
  }
  clearTimeout(expiry);
  recent = { ranked, savingLine, locatedAt };
  expiry = setTimeout(clearRecentLondonPints, remaining);
  for (const listener of listeners) listener();
}

export function readRecentLondonPints() {
  return recent && Date.now() < recent.locatedAt + maxAge ? recent : null;
}
