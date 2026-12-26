// WHICH PUB THE MAP'S BOTTOM CARD NAMES, AND WHAT IT MAY CLAIM.
//
// The card names the cheapest pint near the reader when the reader has shared
// a location, and the cheapest pint in the whole city when the reader has not.
// Both answers come from the city's pack: recent prices from the cheapest hunt
// in the hunt's own order. The map's
// loaded cells are never the answer, because they are only the part of the
// city the phone has fetched.

import { recentCheapestPintPrice } from "@/lib/cheapestPintFreshness";
import type { CityId } from "@/lib/cities";
import { londonDayKey } from "@/lib/londonHour";
import type { PricedPoint } from "@/lib/nearMeAnswer";

/** `top` holds only the rows a city answer needs. `all` holds every row. */
export const CHEAPEST_PINT_PACK_SCOPES = ["top", "all"] as const;
export type CheapestPintPackScope = (typeof CHEAPEST_PINT_PACK_SCOPES)[number];

export type CheapestPintRow = {
  id: string;
  name: string;
  area: string;
  priceGbp: number;
  /** ISO day the figure was read or observed. */
  on: string;
  /** Absent when no list holds the pub's point. Such a pub is never called near. */
  at?: [lat: number, lng: number];
};

export type CheapestPintPack = {
  cityId: CityId;
  cityName: string;
  /** Cheapest first, in the hunt's order. */
  rows: CheapestPintRow[];
  /** True only when the city holds no published pint price at all. */
  noPrices: boolean;
  /** The hunt found prices, but none could rank in the recent list. */
  noRecentPrices?: boolean;
};

/** Keep the cheapest row and each successor that can win after older rows expire. */
export function topCheapestPintRows(rows: readonly CheapestPintRow[]): CheapestPintRow[] {
  let newestDay = "";
  return rows.filter((row) => {
    if (row.on <= newestDay) return false;
    newestDay = row.on;
    return true;
  });
}

/**
 * The confirmed pints drinkers priced today (lib/goldenPint.ts). `rows` are
 * pubs the map holds. `unplaced` are pubs it does not hold, known by id only.
 */
export type LivePints = {
  rows: readonly CheapestPintRow[];
  unplaced: readonly { id: string; priceGbp: number }[];
};

/**
 * The pack with today's live pints laid over it. A live figure replaces the
 * pack's row for the same pub. A live pint at a pub that no list here can name
 * is left out.
 */
function withLivePints(rows: readonly CheapestPintRow[], live: LivePints | null, today: string | null) {
  const isRecent = recentCheapestPintPrice(today ?? londonDayKey(Date.now()));
  const recent = rows.filter((row) => isRecent(row.on));
  if (!live || !today || live.rows.length + live.unplaced.length === 0) {
    return recent;
  }
  const fresh = new Map(live.rows.filter((row) => row.on === today).map((row) => [row.id, row]));
  const held = new Map(rows.map((row) => [row.id, row]));
  for (const { id, priceGbp } of live.unplaced) {
    const known = held.get(id);
    if (known) fresh.set(id, { ...known, priceGbp, on: today });
  }
  // The sort is stable, so the pack's own row wins a tie on price.
  return [...recent.filter((row) => !fresh.has(row.id)), ...fresh.values()].sort((a, b) => a.priceGbp - b.priceGbp);
}

/** A row's price as the Near me ranker reads it. */
export function listedPintEvidence(value: number, observedAt: string) {
  return { cheapestPrice: value, priceSource: "Cheapest pint list", priceObservedAt: observedAt };
}

/**
 * The pints the card ranks, as the Near me ranker reads them
 * (lib/nearMeAnswer.ts): the pack with today's live pints laid over it, so the
 * Near me sheet and the card print one figure for a pub. A pub with no point
 * is left out, as it is from the card's near answer.
 */
export function cheapestPintPoints(pack: CheapestPintPack, today: string | null = null, live: LivePints | null = null): PricedPoint[] {
  return withLivePints(pack.rows, live, today).flatMap((row) =>
    row.at
      ? [{
          id: row.id,
          name: row.name,
          lat: row.at[0],
          lng: row.at[1],
          borough: row.area,
          ...listedPintEvidence(row.priceGbp, row.on),
        }]
      : [],
  );
}
