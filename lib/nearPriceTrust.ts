import { PINT_DATASET_OBSERVED_AT } from "@/lib/dataFreshness";
import { formatTrustDate } from "@/lib/trustPill";
import type { NearPriceTrustItem } from "@/lib/nearPriceTrustEvidence";
export { resolveNearPriceTrust } from "@/lib/nearPriceTrustEvidence";
export type { NearPriceTrustVenue, NearPriceTrustItem, NearPriceTrustResponse } from "@/lib/nearPriceTrustEvidence";

export const NEAR_PRICE_TRUST_COLLECTED_DATE =
  PINT_DATASET_OBSERVED_AT.toISOString().slice(0, 10);

/**
 * The list caption. It dates the pub list, never a price: each card prints its
 * own row's read, because a re-collection does not re-read every row.
 */
const PUB_LIST_REFRESHED_CAPTION =
  `Pub list refreshed ${formatTrustDate(PINT_DATASET_OBSERVED_AT.getTime())}.`;

export const NEAR_PRICE_TRUST_CAPTION =
  `${PUB_LIST_REFRESHED_CAPTION} Each price shows when it was last read.`;

/** The read behind a near-you venue's price, from its trust answer, or null when none says. */
export function nearPriceTrustObservedAt(
  results: readonly NearPriceTrustItem[],
  venueId: string,
): string | null {
  return results.find((item) => item.venueId === venueId)?.observedAt ?? null;
}
