import "server-only";

import catalogue from "@/data/uk_prices/guinndex.json";
import gaps from "@/data/uk_prices/guinndex_gaps.json";
import revisits from "@/data/uk_prices/guinndex_revisits.json";
import { GUINNDEX_PUBLISHER, guinndexFacts } from "@/lib/harvest/guinndex";
import { priceRowReadDay } from "@/lib/priceReadDay.mjs";
import type { ListedPriceInput } from "@/lib/priceTier";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { currentBaseListedPint, ukBasePriceRows } from "@/lib/ukBasePublishedPrices";
import type { UkPriceBundleRow } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsByVenue } from "@/lib/ukPriceBundle.server";
import { loadVenueAliasResolver, type VenueAliasResolver } from "@/lib/venueAliases";

// The compact price rows do not carry the distinction between a page read
// and a dated report. One venue can own more than one directory page.
const pages = new Map([
  ...guinndexFacts(catalogue, revisits).map(({ fact }) => fact),
  ...gaps.rows,
].map(fact => [fact.sourceUrl, fact]));

type PublishedId = VenueAliasResolver["canonical"];

function canDisplayPintDay(row: UkPriceBundleRow | ListedPriceInput, venueId: string, publishedId: PublishedId) {
  if (!row.sourceUrl || !URL.canParse(row.sourceUrl)) return false;
  const host = new URL(row.sourceUrl).hostname;
  const publisher = row.publisher?.trim().toLowerCase();
  const directory = GUINNDEX_PUBLISHER.toLowerCase();
  if (publisher !== directory && publisher !== directory + " uk" && !/(^|\.)guinndex\.co\.uk\.?$/.test(host)) return true;
  const fact = pages.get(row.sourceUrl);
  const listing = "lane" in row ? row.lane === "listing-site" : row.provenance === "third-party-reported";
  return !!fact && fact.dateBasis === undefined && listing &&
    publishedId(fact.venueId) === publishedId(venueId) &&
    fact.observedAt === row.observedAt && fact.priceGbp === row.priceGbp &&
    fact.drinkLabel === row.drinkLabel && fact.servingSize === row.servingSize;
}

export function canDisplayMenuDay(row: UkPriceBundleRow, publishedId: PublishedId = id => id) {
  return canDisplayPintDay(row, row.venueId, publishedId);
}

// The shard stores only amount and London day. Check every eligible tie.
function matchingPints(rows: readonly UkPriceBundleRow[], priceGbp: number, day: string) {
  const pence = Math.round(priceGbp * 100);
  return rows.filter(row => Math.round(row.priceGbp * 100) === pence &&
    priceRowReadDay({ scraped_at_values: row.observedAt }) === day &&
    currentBaseListedPint([row]));
}

export function canDisplayListedPintDay(
  venueId: string, listed: ListedPriceInput, rows: readonly UkPriceBundleRow[], canonical: PublishedId = id => id,
) {
  const day = priceRowReadDay({ scraped_at_values: listed.observedAt });
  if (!day) return false;
  return canDisplayPintDay(listed, venueId, canonical) &&
    matchingPints(rows, listed.priceGbp, day).every(row => canDisplayPintDay(row, venueId, canonical));
}

/** Show a day only when a listed pint supports the pin and the source permits it. */
export function basePintDisplayDay(
  rows: readonly UkPriceBundleRow[], priceGbp: number, day: string | null, publishedId: PublishedId = id => id,
) {
  if (!day) return null;
  const matches = matchingPints(rows, priceGbp, day);
  return matches.length && matches.every(row => canDisplayPintDay(row, row.venueId, publishedId)) ? day : null;
}

/** Reuse the shard builder's identity and rows. The menu can have different aliases. */
export function basePintDayReader(
  pub: UkBasePub, byVenue: ReadonlyMap<string, readonly UkPriceBundleRow[]>, canonical: PublishedId = id => id,
) {
  const sourceName = pub.unnamed ? "" : pub.sourceName ?? pub.name;
  const address = pub.sourceAddress ?? pub.address;
  const pin = ukBasePriceRows({ ...pub, sourceName, address }, (id) => byVenue.get(id) ?? []);
  // The shard reads the pin and its curated owner. Compare the identities
  // on both sides of a verified join, including former IDs for either side.
  const publishedId = (id: string) => {
    const current = canonical(id);
    return current === pub.id && pub.curatedVenueId ? canonical(pub.curatedVenueId) : current;
  };
  return (amount: number, day: string | null) => basePintDisplayDay(pin, amount, day, publishedId);
}

export async function publishedBasePintDays(pub: UkBasePub) {
  const [bundle, aliases] = await Promise.all([
    ukPriceBundleRowsByVenue(), loadVenueAliasResolver({ joined: false }),
  ]);
  return { displayDay: basePintDayReader(pub, bundle.byVenue, aliases.canonical), publishedId: aliases.canonical };
}
