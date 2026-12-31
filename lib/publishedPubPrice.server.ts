import "server-only";

import { ledgerPublishedPrice } from "@/lib/ledgerPublishedPrice";
import type { PricedVenue } from "@/lib/priceUpdates";
import { pubPageUrl, pubPint, withPubSentRows, type SentPrice } from "@/lib/pubSentPrices.server";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { canDisplayListedPintDay } from "@/lib/ukBasePintDay.server";
import { BUNDLE_DEFAULT_CATEGORY } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { loadVenueAliasResolver } from "@/lib/venueAliases";
import { isPubVenueKind } from "@/lib/venueKindFilters";
import type { Venue } from "@/lib/venues";
import { withZoneEstimate } from "@/lib/zonePriceEstimate";
import { loadVenueZone, loadZonePintIndex } from "@/lib/zonePintIndex.server";

/** `sent` holds the prices the pub sent and we approved. They stand in place of ours. */
export async function readPublishedPubPrice(venue: Venue, sent: readonly SentPrice[] = []) {
  const priceVenue: PricedVenue = { ...venue, sourcedPrice: null };
  // Read only this pub's rows. The builder can move a pin's dated report to its verified owner.
  const [read, { canonical: publishedId }] = await Promise.all([ukPriceBundleRowsFor(venue.id), loadVenueAliasResolver()]);
  const prices = { ...read, publishedId, rows: withPubSentRows(venue, read.rows, sent) };
  let bundle = prices.status === "unavailable" ? null : runtimeBundlePricesForCategory(read.rows, BUNDLE_DEFAULT_CATEGORY);
  if (bundle && isPubVenueKind(venue.kind)) {
    const [zone, zoneIndex] = await Promise.all([loadVenueZone(venue.id), loadZonePintIndex()]);
    bundle = withZoneEstimate(bundle, zone, zoneIndex);
  }
  const own = pubPint(sent, venue, read.rows);
  if (bundle && own) {
    const listed = own.listed ?? {
      priceGbp: own.priceGbp, drinkLabel: own.name, servingSize: "pint",
      sourceUrl: pubPageUrl(venue.id), publisher: venue.name, observedAt: new Date(own.at).toISOString(),
    };
    bundle = { ...bundle, listed };
  }
  const publishedPrice = ledgerPublishedPrice(priceVenue, bundle ?? {});
  const { publishedPint, publishedLane } = publishedPrice;
  const readDay = publishedPint?.observedOn ?? null;
  if (publishedPint && readDay && publishedLane?.lane === "listed" &&
      !canDisplayListedPintDay(venue.id, publishedLane.listed, prices.rows, publishedId)) {
    publishedPrice.publishedPint = { ...publishedPint, observedOn: null };
  }
  return { priceVenue, bundle, prices, publishedPrice, readDay };
}
