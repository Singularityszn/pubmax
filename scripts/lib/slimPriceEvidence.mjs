import { legacyCheapestPriceEvidence, legacyCheapestPriceReadDay } from "../../lib/legacyPriceEvidence.mjs";
import { isComparablePintServing } from "../../lib/comparablePint.mjs";

export function buildSlimPriceEvidence(prices, cheapestPrice, onPintName) {
  const priceObservedAt = legacyCheapestPriceReadDay(prices, cheapestPrice);
  const { priceSource, cheapestPint, measure } = legacyCheapestPriceEvidence(prices, cheapestPrice);
  if (cheapestPint?.trim()) onPintName?.(cheapestPint.trim());
  return {
    ...(cheapestPint && !isComparablePintServing({ cheapestPint, measure }) ? { cheapestPint } : {}),
    ...(measure != null ? { measure } : {}),
    ...(priceSource ? { priceSource } : {}),
    ...(priceObservedAt ? { priceObservedAt } : {}),
  };
}
