import { comparablePint, pintObservationTime } from "@/lib/comparablePint.mjs";
import { isHttpUrl } from "@/lib/httpUrl.mjs";
import { priceRowReadDay } from "@/lib/priceReadDay.mjs";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { bundleRowsByVenue, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import type { SlimVenue } from "@/lib/venuesSlim";

function namedBundlePint(rows: readonly UkPriceBundleRow[], now: number) {
  const { listed } = runtimeBundlePricesForCategory(rows, "beer", now);
  if (!listed?.publisher || !listed.drinkLabel?.trim() || !isHttpUrl(listed.sourceUrl)) return null;
  const price = {
    cheapestPrice: listed.priceGbp, cheapestPint: listed.drinkLabel.trim(), measure: "pint",
    priceSource: listed.publisher,
  };
  if (comparablePint(price) === null) return null;
  const time = pintObservationTime(listed.observedAt, now);
  return {
    price,
    evidence: {
      pence: Math.round(listed.priceGbp * 100), url: listed.sourceUrl,
      observedAt: time === null ? null : new Date(time).toISOString(),
    },
  };
}

export function applySlimListingPrices(
  slim: SlimVenue[],
  rows: readonly UkPriceBundleRow[],
  now = Date.now(),
  nearbyPintNames?: Map<string, string>,
) {
  const byVenue = bundleRowsByVenue(rows);
  for (const venue of slim) {
    if (venue.kind === "restaurant" || venue.anchorLabel) continue;
    const prices = byVenue.get(venue.id);
    if (!prices) continue;
    const selected = namedBundlePint(prices, now);
    if (!selected) continue;
    const { pence, url, observedAt } = selected.evidence;
    // Keep the budget filter and Plan on the same observation as the price badge.
    venue.fairPint = [pence, url, observedAt];
    delete venue.priceObservedAt;
    nearbyPintNames?.delete(venue.id);
    const day = observedAt && priceRowReadDay({ scraped_at_values: observedAt });
    Object.assign(venue, selected.price, { bundlePint: true });
    if (day) venue.priceObservedAt = day;
  }
}
