import { legacyCheapestPriceEvidence, legacyCheapestPriceReadDay, type LegacyPriceEvidenceRow } from "@/lib/legacyPriceEvidence.mjs";

export function openingPriceEvidence(price: number, rows: readonly LegacyPriceEvidenceRow[], slimDigest: string, detailDigest: string): null | { drink: string; source: string; date: string | null } {
  if (!slimDigest || slimDigest !== detailDigest) return null;
  const evidence = legacyCheapestPriceEvidence(rows, price);
  if (!evidence.cheapestPint?.trim() || !evidence.priceSource?.trim()) return null;
  return {
    drink: evidence.cheapestPint.trim(),
    source: evidence.priceSource.trim(),
    date: legacyCheapestPriceReadDay(rows, price),
  };
}
