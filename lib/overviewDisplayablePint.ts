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

export function overviewDisplayablePintGbp({
  cheapestPrice,
  latestContributorPrice,
  latestPintDropAt,
  communityRows,
  replacesEstimate = false,
  now = Date.now(),
}: {
  cheapestPrice: number | null | undefined;
  latestContributorPrice: number | null | undefined;
  latestPintDropAt?: number | null;
  communityRows?: readonly CommunityPrice[] | null;
  /** `canReplaceEstimate` for this venue, the same input the map merge uses. */
  replacesEstimate?: boolean;
  now?: number;
}): number | null {
  const pintDrop =
    latestContributorPrice !== null && latestContributorPrice !== undefined
      ? latestContributorPrice
      : null;

  const beer = confirmedPintPrice(communityRows ?? undefined);
  const candidate = beer ? mapPintOf(beer, () => replacesEstimate, now) : null;
  if (candidate) {
    const dropAt = latestPintDropAt;
    if (
      typeof dropAt === "number" &&
      dropAt > candidate.submittedAt &&
      pintDrop !== null
    ) {
      return pintDrop;
    }
    return candidate.priceGbp;
  }

  if (pintDrop !== null) return pintDrop;

  if (
    typeof cheapestPrice === "number" &&
    Number.isFinite(cheapestPrice) &&
    cheapestPrice > 0
  ) {
    return cheapestPrice;
  }

  return null;
}
