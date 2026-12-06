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
import { haversineKm } from "@/lib/haversine";
import { londonDayKey } from "@/lib/londonHour";
import { WALKABLE_RADIUS_KM, type PricedPoint } from "@/lib/nearMeAnswer";

/**
 * How far "near you" reaches: the Near me sheet's own ring, 1 km in a straight
 * line, about a 12 minute walk. With no listed pint inside it, the card
 * answers for the city instead.
 */
export const CHEAPEST_NEAR_KM = WALKABLE_RADIUS_KM;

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

export type CheapestPintAnswer = {
  row: CheapestPintRow;
  scope: "near" | "city";
  /** Today's Golden Pint: the cheapest pint in the scope with a price dated today. */
  golden: boolean;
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
 * pack's row for the same pub. `unnamedFromGbp` is the cheapest live pint at a
 * pub that no list here can name, and no dearer pint may take the crown.
 */
function withLivePints(rows: readonly CheapestPintRow[], live: LivePints | null, today: string | null) {
  const isRecent = recentCheapestPintPrice(today ?? londonDayKey(Date.now()));
  const recent = rows.filter((row) => isRecent(row.on));
  if (!live || !today || live.rows.length + live.unplaced.length === 0) {
    return { rows: recent, unnamedFromGbp: Infinity };
  }
  const fresh = new Map(live.rows.filter((row) => row.on === today).map((row) => [row.id, row]));
  const held = new Map(rows.map((row) => [row.id, row]));
  let unnamedFromGbp = Infinity;
  for (const { id, priceGbp } of live.unplaced) {
    const known = held.get(id);
    if (known) fresh.set(id, { ...known, priceGbp, on: today });
    else unnamedFromGbp = Math.min(unnamedFromGbp, priceGbp);
  }
  // The sort is stable, so the pack's own row wins a tie on price.
  const merged = [...recent.filter((row) => !fresh.has(row.id)), ...fresh.values()].sort((a, b) => a.priceGbp - b.priceGbp);
  return { rows: merged, unnamedFromGbp };
}

/**
 * The card's pub. A shared location answers from the pints inside
 * `CHEAPEST_NEAR_KM`, and from the city when none is inside it. A price dated
 * `today` takes the crown in its scope, from the pack or from `live`. Null
 * when no list holds a pint.
 */
export function cheapestPintAnswer(
  pack: CheapestPintPack,
  near: { lat: number; lng: number } | null,
  today: string | null,
  live: LivePints | null = null,
): CheapestPintAnswer | null {
  const all = withLivePints(pack.rows, live, today);
  // Cheapest first, and the nearer pub on a tie: the Near me ranker's own order.
  const nearRows = near
    ? all.rows
        .flatMap((row) => {
          const km = row.at ? haversineKm([near.lng, near.lat], [row.at[1], row.at[0]]) : Infinity;
          return km <= CHEAPEST_NEAR_KM ? [{ row, km }] : [];
        })
        .sort((a, b) => a.row.priceGbp - b.row.priceGbp || a.km - b.km)
        .map((entry) => entry.row)
    : [];
  const scope = nearRows.length > 0 ? "near" : "city";
  const rows = scope === "near" ? nearRows : all.rows;
  const priced = today ? rows.find((row) => row.on === today) : undefined;
  const golden = priced && priced.priceGbp <= all.unnamedFromGbp ? priced : undefined;
  const row = golden ?? rows[0];
  return row ? { row, scope, golden: golden !== undefined } : null;
}

/**
 * The pints the card ranks, as the Near me ranker reads them
 * (lib/nearMeAnswer.ts): the pack with today's live pints laid over it, so the
 * Near me sheet and the card print one figure for a pub. A pub with no point
 * is left out, as it is from the card's near answer.
 */
export function cheapestPintPoints(pack: CheapestPintPack, today: string | null = null, live: LivePints | null = null): PricedPoint[] {
  return withLivePints(pack.rows, live, today).rows.flatMap((row) =>
    row.at
      ? [{
          id: row.id,
          name: row.name,
          lat: row.at[0],
          lng: row.at[1],
          cheapestPrice: row.priceGbp,
          borough: row.area,
          priceSource: "Cheapest pint list",
          priceObservedAt: row.on,
        }]
      : [],
  );
}

/** The card's lead line. It always says which scope the claim covers. */
export function cheapestPintLead(answer: Pick<CheapestPintAnswer, "scope" | "golden">, cityName: string): string {
  const where = answer.scope === "near" ? "near you" : `in ${cityName}`;
  return answer.golden ? `Golden Pint · cheapest pint priced today ${where}` : `Cheapest pint ${where}`;
}

export function cheapestPintEmptyLine(pack: CheapestPintPack): string | null {
  if (pack.noPrices) return `No pint prices in ${pack.cityName} yet`;
  if (pack.noRecentPrices || pack.rows.length > 0) return `No recent pint prices in ${pack.cityName}`;
  return null;
}
