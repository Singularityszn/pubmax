import "server-only";

import type { CityId } from "@/lib/cities";
import { formatZoneGbp, type ZonePintIndex } from "@/lib/zones";

export function mapPricesReadLineFor(cityId: CityId, index: ZonePintIndex | null): string | null {
  return cityId === "london" ? zonePintSummary(index) : null;
}

/** Compare the published extremes only when two zones cleared the sample floor. */
export function zonePintSummary(index: ZonePintIndex | null): string | null {
  if (!index?.dearest || !index.cheapest || index.dearest.zone === index.cheapest.zone) return null;
  return `Zone ${index.dearest.zone}'s median cheapest pint is ${formatZoneGbp(index.dearest.medianGbp)}. Zone ${index.cheapest.zone}'s is ${formatZoneGbp(index.cheapest.medianGbp)}.`;
}
