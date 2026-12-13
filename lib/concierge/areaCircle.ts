import type { CityId } from "@/lib/cities";
import { nightAreaForMapQuery, nightAreaOverBorough } from "@/lib/nightAreas";

/**
 * A named night area ("Soho") is a circle on the map, which finds the pubs the
 * borough label hides. Any other area word has no circle and keeps the text
 * rules in rankConciergeVenues. An alias ("Clapham Junction") resolves to its
 * canonical area, so distances are measured from, and labelled with, that
 * area's own name ("Clapham"), never the alias. `only` marks a name that means
 * the night area in place of its borough ("Camden"). Shared by the Ask tools
 * and the Pal eval's independent answer-key resolver, so the two cannot drift.
 */
export function areaCircleForAsk(
  cityId: CityId,
  area: string | undefined,
): { lat: number; lng: number; radiusKm: number; label: string; only: boolean } | undefined {
  const nightArea = area ? nightAreaForMapQuery(cityId, area) : null;
  return nightArea
    ? { ...nightArea.centre, radiusKm: nightArea.radiusKm, label: nightArea.name, only: nightAreaOverBorough(cityId, area!) !== null }
    : undefined;
}
