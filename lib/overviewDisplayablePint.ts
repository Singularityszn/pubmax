// The drinker's pint figure the pin paints, for the venue Overview's price lane.
//
// Authority order mirrors mergeCommunityPriceSignals: the community beer figure
// the map paints (`mapPintOf`), unless a newer Pint Drop outranks it, then the
// unmerged Pint Drop. Any other uncorroborated community report never wins.

import {
  confirmedPintPrice,
  mapPintOf,
  type CommunityPrice,
} from "@/lib/communityPrice";
import { observationOrder } from "@/lib/priceObservationDate";

export const REPORTED_PINT_LABEL = "PUBMAXX reported pint";

type PaintedPintInput = {
  latestContributorPrice: number | null | undefined;
  latestPintDropAt?: number | null;
  communityRows?: readonly CommunityPrice[] | null;
  /** `canReplaceEstimate` for this venue, the same input the map merge uses. */
  replacesEstimate?: boolean;
  now?: number;
};

/**
 * The drinker figure the pin paints and when it was observed: the
 * merged `latestContributorPrice` the map hands its pins. A price
 * lane fed this cannot call a pub unpriced while its pin shows a price.
 */
export function mapPaintedPint({
  latestContributorPrice,
  latestPintDropAt,
  communityRows,
  replacesEstimate = false,
  now,
}: PaintedPintInput): { priceGbp: number; observedAt: number | null } | null {
  const pintDrop =
    latestContributorPrice !== null && latestContributorPrice !== undefined
      ? { priceGbp: latestContributorPrice, observedAt: latestPintDropAt ?? null }
      : null;

  const beer = confirmedPintPrice(communityRows ?? undefined);
  const candidate = beer ? mapPintOf(beer, () => replacesEstimate, now) : null;
  if (!candidate) return pintDrop;
  const observedAt = observationOrder(candidate.submittedAt, now);
  if (
    typeof latestPintDropAt === "number" &&
    latestPintDropAt > observedAt &&
    pintDrop !== null
  ) {
    return pintDrop;
  }
  return { priceGbp: candidate.priceGbp, observedAt: Number.isFinite(observedAt) ? observedAt : null };
}
