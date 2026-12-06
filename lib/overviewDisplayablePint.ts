// The pint figure the venue Overview treats as "today" for pubs — the stack
// mug-check and then-and-now compare against, not the ungated community row.
//
// Authority order mirrors mergeCommunityPriceSignals:
//   1. the community beer figure the map paints (`mapPintOf`), unless a Pint
//      Drop we know is newer outranks it;
//   2. the unmerged Pint Drop (`latestContributorPrice`);
//   3. curated cheapest on record (`cheapestPrice`, sourced or baseline).
//
// Any other uncorroborated community report never wins, so the yardstick
// matches the figure on the pin.

import {
  confirmedPintPrice,
  mapPintOf,
  type CommunityPrice,
} from "@/lib/communityPrice";

type PaintedPintInput = {
  latestContributorPrice: number | null | undefined;
  latestPintDropAt?: number | null;
  communityRows?: readonly CommunityPrice[] | null;
  /** `canReplaceEstimate` for this venue, the same input the map merge uses. */
  replacesEstimate?: boolean;
  now?: number;
};

/**
 * The drinker figure the pin paints and when it was observed: steps 1 and 2
 * above, the merged `latestContributorPrice` the map hands its pins. A price
 * lane fed this cannot call a pub unpriced while its pin shows a price.
 */
export function mapPaintedPint({
  latestContributorPrice,
  latestPintDropAt,
  communityRows,
  replacesEstimate = false,
  now = Date.now(),
}: PaintedPintInput): { priceGbp: number; observedAt: number | null } | null {
  const pintDrop =
    latestContributorPrice !== null && latestContributorPrice !== undefined
      ? { priceGbp: latestContributorPrice, observedAt: latestPintDropAt ?? null }
      : null;

  const beer = confirmedPintPrice(communityRows ?? undefined);
  const candidate = beer ? mapPintOf(beer, () => replacesEstimate, now) : null;
  if (!candidate) return pintDrop;
  if (
    typeof latestPintDropAt === "number" &&
    latestPintDropAt > candidate.submittedAt &&
    pintDrop !== null
  ) {
    return pintDrop;
  }
  return { priceGbp: candidate.priceGbp, observedAt: candidate.submittedAt };
}

export function overviewDisplayablePintGbp({
  cheapestPrice,
  ...painted
}: PaintedPintInput & { cheapestPrice: number | null | undefined }): number | null {
  const pint = mapPaintedPint(painted);
  if (pint !== null) return pint.priceGbp;

  if (
    typeof cheapestPrice === "number" &&
    Number.isFinite(cheapestPrice) &&
    cheapestPrice > 0
  ) {
    return cheapestPrice;
  }

  return null;
}
