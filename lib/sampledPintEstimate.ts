import type { EstimatedPriceInput } from "@/lib/priceTier";

export function isSampledPintEstimate(value: unknown): value is EstimatedPriceInput {
  if (!value || typeof value !== "object") return false;
  const row = value as Record<string, unknown>;
  return typeof row.priceGbp === "number" && Number.isFinite(row.priceGbp) && row.priceGbp >= 2 && row.priceGbp <= 12 &&
    Number.isInteger(row.sampleSize) && (row.sampleSize as number) >= 3 &&
    typeof row.computedAt === "string" && Number.isFinite(Date.parse(row.computedAt)) &&
    typeof row.basis === "string" && /^(nearby:(?:0\.8|2)|locality:.+|postcode_area:[A-Z]{1,2}|nearest_region:[A-Z]{1,2}|uk_median:UK|regional_baseline:.+|chain_menu:.+)$/.test(row.basis);
}
