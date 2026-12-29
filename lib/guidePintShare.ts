import { pintShareFrom } from "@/lib/pintShare";
import type { VenuePriceEvidence } from "@/lib/venuePriceEvidence";

export const GUIDE_SHARE_LIMIT = 3;

export function guidePintShare(
  venue: { id: string; name: string },
  evidence: Pick<VenuePriceEvidence, "priceGbp" | "publisher" | "observedAt" | "drinkLabel" | "sourceKind"> | null,
) {
  if (evidence?.sourceKind !== "listed" || !evidence.drinkLabel?.trim()) return null;
  const share = pintShareFrom({
    venueId: venue.id, name: venue.name, priceGbp: evidence.priceGbp,
    publisher: evidence.publisher?.label, observedAt: evidence.observedAt,
  });
  return share && { ...share, drinkLabel: evidence.drinkLabel };
}
