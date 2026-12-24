import "server-only";

import type { CityId } from "@/lib/cities";
import type { ConciergeVenue } from "@/lib/concierge/rank";
import { canReplaceEstimate, COMMUNITY_PRICE_CORROBORATION_THRESHOLD, drivesMap, mapPintOf, type CommunityPrice, type RecordedPriceFields } from "@/lib/communityPrice";
import { pintDropsStore } from "@/lib/pintDropsStore";
import { pintTrustFor, pintTrustSignalFields } from "@/lib/pintTrust";
import { runtimeBundlePricesForCategory } from "@/lib/runtimeBundlePrices";
import { BUNDLE_DEFAULT_CATEGORY } from "@/lib/ukPriceBundle";
import { ukPriceBundleRowsFor } from "@/lib/ukPriceBundle.server";
import { venuePriceLane, venuePriceLaneObservedGbp } from "@/lib/venuePriceLane";

/** The listed pint that Pal states for a pub, and the pub with that price on its record. */
export async function palRecordedPint(venue: ConciergeVenue) {
  const read = await ukPriceBundleRowsFor(venue.id);
  const bundle = runtimeBundlePricesForCategory(read.rows, BUNDLE_DEFAULT_CATEGORY);
  const lane = venuePriceLane({ cheapestPrice: venue.cheapestPrice }, null, null, bundle);
  const recordedPrice = lane ? venuePriceLaneObservedGbp(lane) : null;
  const listing = lane?.lane === "listed" ? lane.listed : null;
  const recordedVenue: ConciergeVenue = listing
    ? { ...venue, cheapestPrice: recordedPrice, priceSource: listing.publisher ?? "Published menu", priceObservedAt: listing.observedAt }
    : venue;
  // The drink the price was listed for. A listing's own label never borrows the venue record's.
  const drink = (listing ? listing.drinkLabel : venue.cheapestPint)?.trim() || null;
  return { bundle, recordedPrice, recordedVenue, drink, unavailable: read.status === "unavailable" };
}

/** The Pint Drop the map paints for this pub, or undefined when the drop lane could not be read. */
async function mapDropPint(venueId: string, cityId: CityId, now?: number): Promise<CommunityPrice | null | undefined> {
  try {
    const drops = await pintDropsStore().listVisible(venueId, undefined, undefined, cityId);
    const { latestContributorPrice, latestContributorAt } = pintTrustSignalFields(pintTrustFor(drops, now));
    return latestContributorPrice === null ? null : {
      venueId, drinkCategory: "beer", priceGbp: latestContributorPrice, submittedAt: latestContributorAt ?? 0,
      source: "community", corroborations: COMMUNITY_PRICE_CORROBORATION_THRESHOLD,
    };
  } catch {
    return undefined;
  }
}

/**
 * The logged prices Pal may state for a pub: the figures the map would paint, the pint first.
 * A confirmed Pint Drop is the pint unless a newer community price is.
 * `venue` carries the recorded price Pal decided, so a listed pint blocks a lone report.
 */
export async function palCommunityPrices(
  prices: readonly CommunityPrice[],
  venue: RecordedPriceFields,
  { pintOnly, cityId, now }: { pintOnly: boolean; cityId: CityId; now?: number },
): Promise<CommunityPrice[]> {
  const drop = await mapDropPint(venue.id, cityId, now);
  const replacesEstimate = drop === null && canReplaceEstimate(venue, null);
  const pint = prices.flatMap((p) => (p.drinkCategory === "beer" ? mapPintOf(p, () => replacesEstimate) ?? [] : []))[0] ?? null;
  const shown = drop && (!pint || drop.submittedAt > pint.submittedAt) ? drop : pint;
  const others = pintOnly ? [] : prices.filter((p) => p.drinkCategory !== "beer" && drivesMap(p));
  return shown ? [shown, ...others] : others;
}
