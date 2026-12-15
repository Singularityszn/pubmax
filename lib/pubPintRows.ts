// The pint list a pub's own page prints: one row per pour, cheapest first, and
// the receipt each figure stands on. A pure read over the venue's price rows.

import { answerEvidenceFor, type AnswerPublisher } from "@/lib/landingHero";
import { newestPintRowPrices } from "@/lib/newestBeerPrice";
import { isLivePintPriceRow } from "@/lib/priceRowEligibility.mjs";
import type { VenuePrice } from "@/lib/venues";

type PintReceipt = { publisher: AnswerPublisher | null; observedOn: string | null };
export type PubPintRow = { name: string; price: number; receipt: PintReceipt };

/**
 * "BIRRA MORETTI" reads as a shout; the source files some names in capitals.
 * A letter is raised only where a word starts, so "WESTON'S" keeps its small s.
 */
export function pintDisplayName(name: string): string {
  if (name !== name.toUpperCase()) return name;
  return name.toLowerCase().replace(/(^|[\s(/-])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase());
}

/** One price per pint name, the one the map pin reads (`newestPintRowPrices`), cheapest first. */
export function pubPintRows(prices: readonly VenuePrice[]): PubPintRow[] {
  const cheapest = new Map<string, { name: string; price: number; rows: VenuePrice[] }>();
  const pints = prices.filter((row) =>
    typeof row.price_gbp === "number" && Number.isFinite(row.price_gbp)
    && typeof row.pint_name === "string" && row.pint_name.trim() && isLivePintPriceRow(row));
  for (const row of newestPintRowPrices(pints)) {
    if (typeof row.price_gbp !== "number") continue;
    const key = row.pint_name.trim().toLowerCase();
    const held = cheapest.get(key);
    if (held) {
      held.rows.push(row);
      held.price = Math.min(held.price, row.price_gbp);
    } else cheapest.set(key, { name: pintDisplayName(row.pint_name.trim()), price: row.price_gbp, rows: [row] });
  }
  return [...cheapest.values()].sort((a, b) => a.price - b.price || a.name.localeCompare(b.name))
    .map(({ rows, ...pint }) => {
      const { publisher, observedOn } = answerEvidenceFor({ priceGbp: pint.price, prices: rows.filter((row) => row.price_gbp === pint.price) });
      return { ...pint, receipt: { publisher, observedOn } };
    });
}

