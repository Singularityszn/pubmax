import "server-only";

import { mapPintOf } from "@/lib/communityPrice";
import { readCommunityPriceCategoryIndex } from "@/lib/communityPriceStore";
import { pintTrustFor, pintTrustSignalFields } from "@/lib/pintTrust";
import { publicPricedDropsByVenue } from "@/lib/publicPintDropPrices.server";
import { BUNDLE_DEFAULT_CATEGORY } from "@/lib/ukPriceBundle";

/**
 * The pubs where a logged pint takes the place of an estimate, by canonical id. A report that nobody has confirmed
 * does not, so the pub keeps its estimate. Rejects when a source did not answer.
 */
export async function readLoggedPintVenueIds(venueIds: readonly string[]): Promise<Set<string>> {
  const now = Date.now();
  const [drops, community] = await Promise.all([
    publicPricedDropsByVenue(venueIds),
    readCommunityPriceCategoryIndex([BUNDLE_DEFAULT_CATEGORY], now),
  ]);
  if (community.degraded) throw new Error("Logged pint prices unavailable");
  const logged = new Set<string>();
  for (const [venueId, rows] of drops) {
    if (pintTrustSignalFields(pintTrustFor(rows, now)).latestContributorPrice !== null) logged.add(venueId);
  }
  for (const price of community.prices) if (mapPintOf(price, () => true, now)) logged.add(price.venueId);
  return logged;
}
