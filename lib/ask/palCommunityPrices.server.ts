import "server-only";

import type { CityId } from "@/lib/cities";
import { canReplaceEstimate, COMMUNITY_PRICE_CORROBORATION_THRESHOLD, drivesMap, mapPintOf, type CommunityPrice, type RecordedPriceFields } from "@/lib/communityPrice";
import { pintDropsStore } from "@/lib/pintDropsStore";
import { pintTrustFor, pintTrustSignalFields } from "@/lib/pintTrust";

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
