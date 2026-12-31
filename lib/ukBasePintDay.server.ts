import "server-only";

import catalogue from "@/data/uk_prices/guinndex.json";
import gaps from "@/data/uk_prices/guinndex_gaps.json";
import revisits from "@/data/uk_prices/guinndex_revisits.json";
import { GUINNDEX_PUBLISHER, guinndexFacts } from "@/lib/harvest/guinndex";
import { priceRowReadDay } from "@/lib/priceReadDay.mjs";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { currentBaseListedPint, ukBasePriceRows } from "@/lib/ukBasePublishedPrices";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";

// The compact price rows do not carry the distinction between a page read
// and a dated report. One venue can own more than one directory page.
const pages = new Map([
  ...guinndexFacts(catalogue, revisits).map(({ fact }) => fact),
  ...gaps.rows,
].map(fact => [fact.sourceUrl, fact]));

function canDisplayPintDay(row: UkPriceBundleRow) {
  if (!row.sourceUrl || !URL.canParse(row.sourceUrl)) return false;
  const host = new URL(row.sourceUrl).hostname;
  const publisher = row.publisher?.trim().toLowerCase();
  const directory = GUINNDEX_PUBLISHER.toLowerCase();
  if (publisher !== directory && publisher !== directory + " uk" && !/(^|\.)guinndex\.co\.uk\.?$/.test(host)) return true;
  const fact = pages.get(row.sourceUrl);
  return !!fact && fact.dateBasis === undefined && row.lane === "listing-site" &&
    fact.venueId === row.venueId && fact.observedAt === row.observedAt && fact.priceGbp === row.priceGbp &&
    fact.drinkLabel === row.drinkLabel && fact.servingSize === row.servingSize;
}

/** Show a day only when a listed pint supports the pin and the source permits it. */
export function basePintDisplayDay(rows: readonly UkPriceBundleRow[], priceGbp: number, day: string | null) {
  if (!day) return null;
  // The shard stores only amount and London day. Check all ties, even if
  // another drink now leads the menu. A directory read is not a price date.
  const pence = Math.round(priceGbp * 100);
  const matches = rows.filter((row) => Math.round(row.priceGbp * 100) === pence &&
    priceRowReadDay({ scraped_at_values: row.observedAt }) === day &&
    currentBaseListedPint([row]));
  return matches.length && matches.every(canDisplayPintDay) ? day : null;
}

/** Reuse the shard builder's identity and rows. The menu can have different aliases. */
export function basePintDayReader(pub: UkBasePub, byVenue: ReadonlyMap<string, readonly UkPriceBundleRow[]>) {
  const sourceName = pub.unnamed ? "" : pub.sourceName ?? pub.name;
  const address = pub.sourceAddress ?? pub.address;
  const pin = ukBasePriceRows({ ...pub, sourceName, address }, (id) => byVenue.get(id) ?? []);
  return (amount: number, day: string | null) => basePintDisplayDay(pin, amount, day);
}
