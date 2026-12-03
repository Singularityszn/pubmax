import { formatObservedDate } from "@/lib/dataFreshness";
import { DIRECTORY_PROVENANCE_LABEL } from "@/lib/palChat";

/** A listed figure keeps its own publisher and read date internally. A missing part is left out. */
export function listedPriceReceipt(evidence: {
  priceSource?: string;
  priceObservedAt?: string;
}, now = Date.now()): string {
  const source = evidence.priceSource?.trim();
  const read = evidence.priceObservedAt ? Date.parse(evidence.priceObservedAt) : Number.NaN;
  const date = Number.isFinite(read) && read <= now ? formatObservedDate(new Date(read)) : null;
  const parts = [source ? `${source}.` : null, date ? `Source read ${date}.` : null].filter(Boolean);
  return parts.length > 0 ? parts.join(" ") : DIRECTORY_PROVENANCE_LABEL;
}
