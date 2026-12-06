import "server-only";

import type { CityId } from "@/lib/cities";
import { canReplaceEstimate, drivesMap, isAccountPint, mapPintOf, type CommunityPrice, type RecordedPriceFields } from "@/lib/communityPrice";
import { pintDropsStore } from "@/lib/pintDropsStore";
import { pintTrustFor, pintTrustSignalFields } from "@/lib/pintTrust";

/** The Pint Drop figure the map paints for this pub, or undefined when the drop lane could not be read. */
async function mapDropPrice(venueId: string, cityId: CityId, now?: number): Promise<number | null | undefined> {
  try {
    const drops = await pintDropsStore().listVisible(venueId, undefined, undefined, cityId);
    return pintTrustSignalFields(pintTrustFor(drops, now)).latestContributorPrice;
  } catch {
    return undefined;
  }
}

/**
 * The community rows Pal may state for a pub: the figures the map would paint.
 * `venue` carries the recorded price Pal decided, so a listed pint blocks a lone report.
 */
export async function palCommunityPrices(
  prices: readonly CommunityPrice[],
  venue: RecordedPriceFields,
  { pintOnly, cityId, now }: { pintOnly: boolean; cityId: CityId; now?: number },
): Promise<CommunityPrice[]> {
  const replacesEstimate = canReplaceEstimate(venue, null) && prices.some((p) => isAccountPint(p, now)) &&
    await mapDropPrice(venue.id, cityId, now) === null;
  return prices.flatMap((p) => {
    if (pintOnly && p.drinkCategory !== "beer") return [];
    const shown = p.drinkCategory === "beer" ? mapPintOf(p, () => replacesEstimate, now) : drivesMap(p, now) ? p : null;
    return shown ? [shown] : [];
  });
}
