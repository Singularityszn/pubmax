// WHICH PUB THE MAP'S BOTTOM CARD NAMES, AND WHAT IT MAY CLAIM.
//
// The card names the cheapest pint near the reader when the reader has shared
// a location, and the cheapest pint in the whole city when the reader has not.
// Both answers come from the city's pack: recent prices from the cheapest hunt
// in the hunt's own order. The map's
// loaded cells are never the answer, because they are only the part of the
// city the phone has fetched.

import type { Route } from "next";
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
  /** The hunt's own map link, present when the pub opens from it and not from its id. */
  href?: Route;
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
 * The card's pub. A shared location answers from the pints inside
 * `CHEAPEST_NEAR_KM`, and from the city when none is inside it. A price dated
 * `today` takes the crown in its scope. Null when the pack holds no pint.
 */
export function cheapestPintAnswer(
  pack: CheapestPintPack,
  near: { lat: number; lng: number } | null,
  today: string | null,
): CheapestPintAnswer | null {
  const isRecent = recentCheapestPintPrice(today ?? londonDayKey(Date.now()));
  const recent = pack.rows.filter((row) => isRecent(row.on));
  const nearRows = near
    ? recent.filter((row) => row.at && haversineKm([near.lng, near.lat], [row.at[1], row.at[0]]) <= CHEAPEST_NEAR_KM)
    : [];
  const scope = nearRows.length > 0 ? "near" : "city";
  const rows = scope === "near" ? nearRows : recent;
  const golden = rows.find((row) => row.on === today);
  const row = golden ?? rows[0];
  return row ? { row, scope, golden: golden !== undefined } : null;
}

export function cheapestPintPoints(pack: CheapestPintPack, today: string): PricedPoint[] {
  const isRecent = recentCheapestPintPrice(today);
  return pack.rows.flatMap((row) => row.at && isRecent(row.on)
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
    : []);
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
