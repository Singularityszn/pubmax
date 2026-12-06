// Where people are going: London pubs ranked by how many drinkers logged a
// price there this week. Real logs only. A demo seed, an anecdote, a private
// or hidden log and a withdrawn account never count, and a pub nobody logged
// is unknown, so it never appears as quiet.

import { DAY_MS } from "@/lib/dayMs";

export const TONIGHT_GOING_WINDOW_MS = 7 * DAY_MS;

/** Rows per list. */
const TONIGHT_GOING_LIMIT = 5;

/** Fewer pubs than this with a drinker on record, and the page says so instead of ranking. */
export const TONIGHT_GOING_MIN_PUBS = 10;

/** `drinker` is a stable account key for the log, never a handle a rename can change. */
export type TonightGoingLog = { venueId: string; drinker: string };

export type TonightGoingPubSource = {
  name: string;
  area: string;
  /** The pub's cheapest listed pint in pounds, or null. */
  priceGbp: number | null;
  mapHref?: string;
};

export type TonightGoingPub = TonightGoingPubSource & { venueId: string; drinkers: number };

/** Busy and Quiet, or null when too few pubs have a drinker on record to rank. */
export type TonightGoing = { busy: TonightGoingPub[]; quiet: TonightGoingPub[] } | null;

export function tonightGoing(
  logs: readonly TonightGoingLog[],
  pubs: ReadonlyMap<string, TonightGoingPubSource>,
): TonightGoing {
  const drinkers = new Map<string, Set<string>>();
  for (const { venueId, drinker } of logs) {
    const who = drinker.trim();
    if (!who || !pubs.has(venueId)) continue;
    const seen = drinkers.get(venueId) ?? new Set<string>();
    seen.add(who);
    drinkers.set(venueId, seen);
  }
  if (drinkers.size < TONIGHT_GOING_MIN_PUBS) return null;
  const rows = [...drinkers].map(([venueId, seen]) => ({ ...pubs.get(venueId)!, venueId, drinkers: seen.size }));
  const byName = (a: TonightGoingPub, b: TonightGoingPub) => a.name.localeCompare(b.name, "en-GB") || a.venueId.localeCompare(b.venueId);
  return {
    busy: [...rows].sort((a, b) => b.drinkers - a.drinkers || byName(a, b)).slice(0, TONIGHT_GOING_LIMIT),
    quiet: [...rows].sort((a, b) => a.drinkers - b.drinkers || byName(a, b)).slice(0, TONIGHT_GOING_LIMIT),
  };
}

/** "1 drinker this week", "12 drinkers this week". */
export function tonightGoingCount(drinkers: number): string {
  return `${drinkers} ${drinkers === 1 ? "drinker" : "drinkers"} this week`;
}
