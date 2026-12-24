import { priceStandingFigure, priceStandingFor } from "@/lib/priceTier";
import { venueBundlePrices, venuePriceLane, venuePriceLaneEstimate, venuePriceLaneObservedGbp } from "@/lib/venuePriceLane";
import type { Venue } from "@/lib/venues";
import type { ZonePintIndex } from "@/lib/zones";

/** The one pint figure a list row prints for a pub, or null when it has none. */
export function venueRowPint(venue: Venue, zoneIndex: ZonePintIndex | null): { priceGbp: number; label?: string } | null {
  const bundle = venueBundlePrices(venue, zoneIndex);
  const lane = venuePriceLane(venue, null, null, bundle);
  // An anchor is another serving, such as a half or a dish.
  if (lane?.lane === "anchor") return null;
  const observed = lane ? venuePriceLaneObservedGbp(lane) : null;
  if (observed !== null) return { priceGbp: observed };
  const standing = priceStandingFor({ estimate: venuePriceLaneEstimate(lane, bundle) });
  return standing.standing === "estimate" && standing.priceGbp !== null
    ? { priceGbp: standing.priceGbp, label: priceStandingFigure(standing) ?? undefined }
    : null;
}
