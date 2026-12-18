// Which rows of the bundled pint dataset may be read as a price TODAY.
//
// A price recorded under an operator that has since left the pub is not
// evidence of today's price. Such a row stays in the dataset as dated history,
// marked `price_superseded`, and every reader skips it: the grouping in
// lib/venues.ts (Tonight, the venue sheet, the Pint Index, plan evidence), the
// /about numbers and the map pin builder in scripts/build_slim_index.mjs.
//
// Plain ESM with a .d.mts sidecar so the TypeScript app and the .mjs build
// scripts read ONE rule.
//
// A marker that is present but malformed still retires the row: the marker is
// a claim that the figure is stale, and a stale figure shown as live is the
// worse error. `priceSupersededErrors` names what is wrong with it so a data
// fence can fail loudly.
//
// A figure outside the pint band is not read as a price either. The harvest
// lanes already drop such a figure before it is written (`CATEGORY_PRICE_BANDS`
// in lib/harvest/ukPriceCrawl.ts, pinned equal to this band); the older
// Pint Prices lane never had that guard, and its £1.99 Bud Light rows led the
// cheapest-pint lists. Unlike a superseded row, an out-of-band row still tells
// the pub's story (its amenities, website and photo), because only the figure is
// in doubt, not the pub.
//
// A bottle, a can or a half is a price, but never the pub's PINT price. The
// Pint Prices lane files "BOTTLED BEER" rows beside its pints, and an £8 bottle
// stood as a pub's pint on its sheet and pin. The row stays in the pub's price
// rows under its own name; only `isLivePintPriceRow` may give the pint figure.
// The serving rule is the comparable-pint one.
//
// A London row read only off the price site's borough map was never seen at
// the pub: neither the pub's own page on that site nor the pub's website showed
// it. Like an out-of-band row, it keeps the pub's story and gives no price.
//
// The UK price bundle answers to the same rule through `isLivePintBundleRow`.
// Its harvest filed a "~ 1/2 pint Tonic" line as beer, and that half stood as
// the pub's figure in the map list.

import { isComparablePintServing, isPintServingField } from "./comparablePint.mjs";
import { legacyPriceReadOnlyOffBoroughMap } from "./legacyPriceEvidence.mjs";

/**
 * The plausible price of a pint in a UK pub, in pounds. Below the floor is a
 * deal, a half or a typo; above the ceiling is a cocktail, a jug or a tab.
 */
export const PINT_PRICE_BAND_GBP = Object.freeze({ minGbp: 2, maxGbp: 12 });

export const PRICE_SUPERSEDED_REASONS = Object.freeze([
  // The operator that published the price left the pub: sold, closed or handed
  // to a new operator, on a day a public source states.
  "operator_change",
]);

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

function isIsoDay(value) {
  return typeof value === "string" && ISO_DAY.test(value) && !Number.isNaN(Date.parse(value));
}

/** True when the row carries a `price_superseded` marker of any shape. */
export function isSupersededPriceRow(row) {
  const marker = row?.price_superseded;
  return marker !== undefined && marker !== null;
}

/**
 * True when the row's figure sits outside the pint band. A row with no figure
 * is unpriced, not implausible, so it answers false.
 */
export function isOutOfBandPriceRow(row) {
  const price = row?.price_gbp;
  if (typeof price !== "number" || !Number.isFinite(price)) return false;
  return price < PINT_PRICE_BAND_GBP.minGbp || price > PINT_PRICE_BAND_GBP.maxGbp;
}

/** True when the row may tell the pub's story: its amenities, website and photo. */
export function isCurrentVenueRow(row) {
  return !isSupersededPriceRow(row);
}

/** True when the row may be read as a price today. */
export function isLivePriceRow(row) {
  return isCurrentVenueRow(row) && !isOutOfBandPriceRow(row) && !legacyPriceReadOnlyOffBoroughMap(row);
}

/** True when the row is a live price whose serving is a pint. The pub's pint figure is `isBeerPintPriceRow`, which also refuses cider. */
export function isLivePintPriceRow(row) {
  return isLivePriceRow(row) && isComparablePintServing({ measure: row.measure ?? undefined, cheapestPint: row.pint_name });
}

/**
 * True when a UK bundle row (lib/ukPriceBundle.ts) may give the pub's pint
 * figure: a beer row that `isLivePintPriceRow` reads as a pint, whose own
 * serving field is absent or states a pint.
 */
export function isLivePintBundleRow(row) {
  if (row?.category !== "beer") return false;
  if (row.servingSize != null && !isPintServingField(row.servingSize)) return false;
  return isLivePintPriceRow({ price_gbp: row.priceGbp, pint_name: row.drinkLabel });
}

/** True when a UK bundle row is a live pint whose own serving field states a pint. */
export function isStatedLivePintBundleRow(row) {
  return isPintServingField(row?.servingSize) && isLivePintBundleRow(row);
}

/** Every problem with a row's `price_superseded` marker; empty when it is sound or absent. */
export function priceSupersededErrors(row) {
  if (!isSupersededPriceRow(row)) return [];
  const marker = row.price_superseded;
  if (typeof marker !== "object" || Array.isArray(marker)) {
    return ["price_superseded must be an object"];
  }
  const errors = [];
  if (!PRICE_SUPERSEDED_REASONS.includes(marker.reason)) {
    errors.push(`price_superseded.reason must be one of ${PRICE_SUPERSEDED_REASONS.join(", ")}`);
  }
  if (typeof marker.operator !== "string" || !marker.operator.trim()) {
    errors.push("price_superseded.operator must name the operator that left");
  }
  if (!isIsoDay(marker.left_on)) {
    errors.push("price_superseded.left_on must be the YYYY-MM-DD day a source states the operator left");
  }
  if (typeof marker.evidence !== "string" || !marker.evidence.trim()) {
    errors.push("price_superseded.evidence must say what the sources state");
  }
  if (
    !Array.isArray(marker.evidence_urls) ||
    marker.evidence_urls.length === 0 ||
    !marker.evidence_urls.every((url) => typeof url === "string" && url.startsWith("https://"))
  ) {
    errors.push("price_superseded.evidence_urls must be one or more https URLs");
  }
  if (!isIsoDay(marker.recorded_on)) {
    errors.push("price_superseded.recorded_on must be the YYYY-MM-DD day the marker was written");
  }
  return errors;
}
