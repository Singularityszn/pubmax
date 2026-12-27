import type { CityId } from "@/lib/cities";
import { getNightAreasForCity } from "@/lib/nightAreas";

const MISS_AREA_NAME_LIMIT = 2;

/** An outward district alone cannot identify a pub address. */
export function isMapPostcodeDistrict(query: string): boolean {
  return /^[A-Z]{1,2}\d[A-Z\d]?$/i.test(query.trim());
}

/** Areas a missed search may suggest: only ones this city's map search can find. */
export function mapSearchMissAreaNames(cityId: CityId, includeLocalResults: boolean): string[] {
  if (!includeLocalResults) return [];
  return getNightAreasForCity(cityId).slice(0, MISS_AREA_NAME_LIMIT).map((area) => area.name);
}
