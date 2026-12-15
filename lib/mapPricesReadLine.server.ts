import "server-only";

import type { CityId } from "@/lib/cities";
import { zonePintSummary, type ZonePintIndex } from "@/lib/zones";

export function mapPricesReadLineFor(cityId: CityId, index: ZonePintIndex | null): string | null {
  return cityId === "london" ? zonePintSummary(index) : null;
}
