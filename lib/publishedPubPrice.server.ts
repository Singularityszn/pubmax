import "server-only";

import { usesLondonPriceIndex } from "@/lib/cityVenueIds";
import { ledgerPublishedPrice } from "@/lib/ledgerPublishedPrice";
import { mergePriceUpdates, parsePriceUpdates } from "@/lib/priceUpdates";
import { venueUpdateKey } from "@/lib/pubMap";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { BUNDLE_DEFAULT_CATEGORY } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import type { Venue } from "@/lib/venues";
import { withZoneEstimate } from "@/lib/zonePriceEstimate";
import { loadVenueZone, loadZonePintIndex } from "@/lib/zonePintIndex.server";
import rawPriceUpdates from "@/public/data/price_updates/latest.json";

export async function readPublishedPubPrice(venue: Venue) {
  const priceVenue = mergePriceUpdates(
    [venue],
    usesLondonPriceIndex(venue.id) ? parsePriceUpdates(rawPriceUpdates) : [],
    venueUpdateKey,
  )[0]!;
  const prices = await ukPriceBundleRowsFor(venue.id);
  let bundle = prices.status === "unavailable" ? null : runtimeBundlePricesForCategory(prices.rows, BUNDLE_DEFAULT_CATEGORY);
  if (bundle && isPubVenueKind(venue.kind)) {
    const [zone, zoneIndex] = await Promise.all([loadVenueZone(venue.id), loadZonePintIndex()]);
    bundle = withZoneEstimate(bundle, zone, zoneIndex);
  }
  return { priceVenue, bundle, prices, publishedPrice: ledgerPublishedPrice(priceVenue, bundle ?? {}) };
}
