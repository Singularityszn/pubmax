import "server-only";

import { DEFAULT_CITY_ID, listEnabledCities, type CityId } from "@/lib/cities";
import { getNightAreasForCity } from "@/lib/nightAreas";
import { indexedCityCentre } from "@/lib/ukPlaceIndex.server";

export type NearArea = {
  cityId: CityId;
  slug: string;
  label: string;
  centre: { lat: number; lng: number };
};

export function regionalNearAreas(): NearArea[] {
  return listEnabledCities().flatMap((city): NearArea[] => {
    const { id, displayName } = city;
    if (id === DEFAULT_CITY_ID) return [];
    const areas = getNightAreasForCity(id);
    if (areas.length) return areas.map(({ slug, name, centre }) => ({
      cityId: id, slug, label: name.startsWith(displayName) ? name : `${displayName} · ${name}`, centre,
    }));
    const centre = indexedCityCentre(city);
    return centre ? [{ cityId: id, slug: id, label: displayName, centre }] : [];
  }).sort((a, b) => a.label.localeCompare(b.label, "en-GB"));
}
