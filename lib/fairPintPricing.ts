import { buildPriceEvidence, priceEvidenceUsableForCeiling } from "@/lib/planRouteEvidence";
import type { FairPintPin } from "@/lib/fairPint";

type PricedPin = FairPintPin & { priceSource?: string };

export function fairPintEvidence(pin: PricedPin | undefined, now: number) {
  const [pence, url, observedAt] = pin?.fairPint ?? [];
  return buildPriceEvidence({ pence, url, observedAt, label: pin?.priceSource ?? "Pint Prices", now });
}

export function fairPence(pin: PricedPin, now: number): number | null {
  if (!pin.fairPint) return null;
  const evidence = fairPintEvidence(pin, now);
  return priceEvidenceUsableForCeiling(evidence) ? evidence.pence : null;
}

export function isFairPint(pin: FairPintPin, ceiling: number, now: number): boolean {
  const pence = fairPence(pin, now);
  return pence !== null && pence <= ceiling;
}
