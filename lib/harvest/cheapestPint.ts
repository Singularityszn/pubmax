// What one Cheapest Pint pub page shows that PubMaxx may take: a pint's price,
// the drink, the age printed beside that price and the page.
//
// The registry row `cheapestpint-uk` (lib/harvest/sourceRegistry.ts) is the
// permission. This module is the reading rule: a price is taken only when the
// page prints its own age beside it ("3 months ago"). The page prints a
// rounded age, never a day, so the observed day is the OLDEST day that age can
// mean: the price is never made to look newer than the page says. A row with
// only a freshness badge, a happy-hour or day deal, a label that names no drink
// or a figure above the beer ceiling is skipped. A cheap full pint has its own serving check.

import { listedBeerPintRow } from "@/lib/beerPintServing";
import { namesSinglePint } from "@/lib/priceRowEligibility.mjs";
import { CATEGORY_PRICE_BANDS } from "@/lib/harvest/ukPriceCrawl";
import { normalizeSiteHarvestLedgerRow } from "@/lib/siteHarvestLedgerCore";

export const CHEAPEST_PINT_SOURCE_ID = "cheapestpint-uk";

/** One printed price row of a pub page. */
export type CheapestPintPriceRow = {
  label: string;
  price: string;
  age: string | null;
  happyHour: boolean;
};

export type CheapestPintObservation = {
  category: "beer" | "other";
  drinkLabel: string;
  servingSize: "Pint";
  priceGbp: number;
  observedAt: string;
};

/** A pub id as the map's pins name it: the page path is `/pub/<id>`. */
export function cheapestPintPubPath(id: unknown): string | null {
  if (typeof id !== "string") return null;
  const trimmed = id.trim();
  if (!trimmed || trimmed.length > 300 || /[/?#\\\s]|\.\./.test(trimmed)) return null;
  return `/pub/${trimmed}`;
}

/** A label that names a day or a club is a deal on those days, not the pub's price. */
const DEAL_LABEL = /\b(?:mon|tues|wednes|thurs|fri|satur|sun)days?\b|\bclub\b/i;

const UNIT_DAYS = { minute: 0, hour: 0, day: 1, month: 31, year: 366 } as const;

/**
 * The oldest day a printed age can mean, as `YYYY-MM-DD`, or null.
 *
 * The page words ages the date-fns way: "about 2 months" is 45 to 60 days,
 * "over 2 years" is 2 years 3 to 9 months, "almost 3 years" is 2 years 9
 * months to 3 years. Each answer steps back one whole unit past the number
 * (plus the qualifier's months), so it is never newer than the real day.
 */
export function cheapestPintObservedDay(age: string | null, readAt: string): string | null {
  if (!age) return null;
  const text = age.trim().toLowerCase().replace(/\s+/g, " ").replace(/ ago$/, "");
  const read = new Date(readAt);
  if (Number.isNaN(read.getTime())) return null;
  let days: number;
  if (text === "less than a minute") {
    days = 1;
  } else {
    const match = /^(?:(about|over|almost) )?(an?|\d{1,3}) (minute|hour|day|month|year)s?$/.exec(text);
    if (!match) return null;
    const [, qualifier, amount, unit] = match;
    const count = amount === "a" || amount === "an" ? 1 : Number(amount);
    const step = UNIT_DAYS[unit as keyof typeof UNIT_DAYS];
    if (unit === "minute" || unit === "hour") days = 1;
    else if (unit === "year") days = count * step + (qualifier === "over" ? 9 * 31 : qualifier === "almost" ? 0 : 3 * 31);
    else days = (count + 1) * step;
  }
  return new Date(read.getTime() - days * 86_400_000).toISOString().slice(0, 10);
}

/**
 * The pint observations one pub page supports.
 *
 * A PRICE NEEDS ITS OWN PRINTED AGE. Every price on the page is a pint (the
 * site takes pint prices only). Cider is published as `other`, the same as
 * cider read from a pub's own menu.
 */
export function readCheapestPintPub(rows: readonly CheapestPintPriceRow[], readAt: string): CheapestPintObservation[] {
  const band = CATEGORY_PRICE_BANDS.beer;
  const observations: CheapestPintObservation[] = [];
  for (const row of rows) {
    const label = row.label.replace(/\s+/g, " ").trim();
    const price = /^£(\d{1,3}(?:\.\d{1,2})?)$/.exec(row.price.trim());
    const observedAt = cheapestPintObservedDay(row.age, readAt);
    if (!/\p{L}/u.test(label) || DEAL_LABEL.test(label) || !price || !observedAt || row.happyHour) continue;
    const priceGbp = Number(price[1]);
    if (!band || priceGbp <= 0 || priceGbp > band.maxGbp) continue;
    const category = normalizeSiteHarvestLedgerRow({ category: "beer", drinkLabel: label }).category === "other" ? "other" : "beer";
    if (priceGbp < band.minGbp && (
      !listedBeerPintRow({ category, drinkLabel: label, servingSize: "Pint" }) ||
      !namesSinglePint(label)
    )) continue;
    observations.push({ category, drinkLabel: label, servingSize: "Pint", priceGbp, observedAt });
  }
  return observations;
}
