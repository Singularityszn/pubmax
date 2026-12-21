import { comparablePint, pintObservationTime } from "@/lib/comparablePint.mjs";
import { isHttpUrl } from "@/lib/httpUrl.mjs";
import type { ListedPriceInput } from "@/lib/priceTier";
import { priceRowReadDay } from "@/lib/priceReadDay.mjs";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { bundleRowsByVenue, type UkPriceBundleRow } from "@/lib/ukPriceBundle";
import type { SlimVenue } from "@/lib/venuesSlim";

/** Apply the same selected beer listing to the public detail and its map pin. */
export function applyListedPint(
  venue: Pick<SlimVenue, "kind" | "anchorLabel" | "fairPint" | "priceObservedAt"
    | "cheapestPrice" | "cheapestPint" | "measure" | "priceSource" | "bundlePint">,
  listed: ListedPriceInput | null,
  now = Date.now(),
): boolean {
  if (venue.kind === "restaurant" || venue.anchorLabel) return false;
  if (!listed?.publisher || !listed.drinkLabel?.trim() || !isHttpUrl(listed.sourceUrl)) return false;
  const price = {
    cheapestPrice: listed.priceGbp, cheapestPint: listed.drinkLabel.trim(), measure: "pint",
    priceSource: listed.publisher,
  };
  if (comparablePint(price) === null) return false;
  const time = pintObservationTime(listed.observedAt, now);
  const observedAt = time === null ? null : new Date(time).toISOString();
  venue.fairPint = [Math.round(listed.priceGbp * 100), listed.sourceUrl, observedAt];
  delete venue.priceObservedAt;
  const day = observedAt && priceRowReadDay({ scraped_at_values: observedAt });
  Object.assign(venue, price, { bundlePint: true });
  if (day) venue.priceObservedAt = day;
  return true;
}

export function applySlimListingPrices(
  slim: SlimVenue[],
  rows: readonly UkPriceBundleRow[],
  now = Date.now(),
  nearbyPintNames?: Map<string, string>,
) {
  const byVenue = bundleRowsByVenue(rows);
  for (const venue of slim) {
    const prices = byVenue.get(venue.id);
    if (!prices) continue;
    const { listed } = runtimeBundlePricesForCategory(prices, "beer", now);
    if (applyListedPint(venue, listed, now)) nearbyPintNames?.delete(venue.id);
  }
}
