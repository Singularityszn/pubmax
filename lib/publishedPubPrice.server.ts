import "server-only";

import { ledgerPublishedPrice } from "@/lib/ledgerPublishedPrice";
import type { PricedVenue } from "@/lib/priceUpdates";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { BUNDLE_DEFAULT_CATEGORY } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import type { Venue } from "@/lib/venues";
import { withZoneEstimate } from "@/lib/zonePriceEstimate";
import { loadVenueZone, loadZonePintIndex } from "@/lib/zonePintIndex.server";

export async function readPublishedPubPrice(venue: Venue) {
  const priceVenue: PricedVenue = { ...venue, sourcedPrice: null };
  const prices = await ukPriceBundleRowsFor(venue.id);
  let bundle = prices.status === "unavailable" ? null : runtimeBundlePricesForCategory(prices.rows, BUNDLE_DEFAULT_CATEGORY);
  if (bundle && isPubVenueKind(venue.kind)) {
    const [zone, zoneIndex] = await Promise.all([loadVenueZone(venue.id), loadZonePintIndex()]);
    bundle = withZoneEstimate(bundle, zone, zoneIndex);
  }
  return { priceVenue, bundle, prices, publishedPrice: ledgerPublishedPrice(priceVenue, bundle ?? {}) };
}
