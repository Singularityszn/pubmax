// WHICH PUB THE MAP'S BOTTOM CARD NAMES, AND WHAT IT MAY CLAIM.
//
// The card names the cheapest pint near the reader when the reader has shared
// a location, and the cheapest pint in the whole city when the reader has not.
// Both answers come from the city's pack: every pint the cheapest hunt lets
// stand in that city (lib/cheapestHunt.ts), in the hunt's own order. The map's
// loaded cells are never the answer, because they are only the part of the
// city the phone has fetched.

import type { CityId } from "@/lib/cities";
import { haversineKm } from "@/lib/haversine";
import { WALKABLE_RADIUS_KM } from "@/lib/nearMeAnswer";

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
  href?: string;
};

export type CheapestPintPack = {
  cityId: CityId;
  cityName: string;
  /** Cheapest first, in the hunt's order. */
  rows: CheapestPintRow[];
  /** True only when the city holds no published pint price at all. */
  noPrices: boolean;
};

export type CheapestPintAnswer = {
  row: CheapestPintRow;
  scope: "near" | "city";
  /** Today's Golden Pint: the cheapest pint in the scope with a price dated today. */
  golden: boolean;
};

/** The rows a city answer reads: the cheapest, and the cheapest on the newest day held. */
export function topCheapestPintRows(rows: readonly CheapestPintRow[]): CheapestPintRow[] {
  const cheapest = rows[0];
  if (!cheapest) return [];
  const newestDay = rows.reduce((day, row) => (row.on > day ? row.on : day), cheapest.on);
  const newest = rows.find((row) => row.on === newestDay);
  return newest && newest !== cheapest ? [cheapest, newest] : [cheapest];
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
  const nearRows = near
    ? pack.rows.filter((row) => row.at && haversineKm([near.lng, near.lat], [row.at[1], row.at[0]]) <= CHEAPEST_NEAR_KM)
    : [];
  const scope = nearRows.length > 0 ? "near" : "city";
  const rows = scope === "near" ? nearRows : pack.rows;
  const golden = today ? rows.find((row) => row.on === today) : undefined;
  const row = golden ?? rows[0];
  return row ? { row, scope, golden: golden !== undefined } : null;
}

/** The card's lead line. It always says which scope the claim covers. */
export function cheapestPintLead(answer: Pick<CheapestPintAnswer, "scope" | "golden">, cityName: string): string {
  const where = answer.scope === "near" ? "near you" : `in ${cityName}`;
  return answer.golden ? `Golden Pint · cheapest pint priced today ${where}` : `Cheapest pint ${where}`;
}

/** What a city with no published pint price says in the card's place. */
export function cheapestPintEmptyLine(cityName: string): string {
  return `No pint prices in ${cityName} yet`;
}
