import { PINT_DATASET_OBSERVED_AT } from "@/lib/dataFreshness";
import type { NearPriceTrustItem } from "@/lib/nearPriceTrustEvidence";
export { resolveNearPriceTrust } from "@/lib/nearPriceTrustEvidence";
export type { NearPriceTrustVenue, NearPriceTrustItem, NearPriceTrustResponse } from "@/lib/nearPriceTrustEvidence";

export const NEAR_PRICE_TRUST_COLLECTED_DATE =
  PINT_DATASET_OBSERVED_AT.toISOString().slice(0, 10);

/** The read behind a near-you venue's price, from its trust answer, or null when none says. */
export function nearPriceTrustObservedAt(
  results: readonly NearPriceTrustItem[],
  venueId: string,
): string | null {
  return results.find((item) => item.venueId === venueId)?.observedAt ?? null;
}
