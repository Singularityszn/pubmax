import "server-only";

import type { CityId } from "@/lib/cities";
export function mapPricesReadLineFor(cityId: CityId): string | null {
  return cityId === "london" ? "London pint prices." : null;
}
