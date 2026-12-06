import { DIRECTORY_PROVENANCE_LABEL } from "@/lib/palChat";

/** A listed figure names its publisher. A price shows no read date. */
export function listedPriceReceipt(evidence: { priceSource?: string }): string {
  const source = evidence.priceSource?.trim();
  return source ? `${source}.` : DIRECTORY_PROVENANCE_LABEL;
}
