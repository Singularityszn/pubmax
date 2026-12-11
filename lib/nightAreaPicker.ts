import { isNightAreaRouteReady, NIGHT_AREAS, type NightArea } from "@/lib/nightAreas";
import { CITIES, DEFAULT_CITY_ID } from "@/lib/cities";

export type NightAreaSelectorGroup = {
  label: "Crawl-ready" | "Not crawl-ready yet";
  disabled: boolean;
  areas: NightArea[];
};

export function nightAreaSelectorGroups(now = new Date()): NightAreaSelectorGroup[] {
  return [
    {
      label: "Crawl-ready",
      disabled: false,
      areas: NIGHT_AREAS.filter((area) => isNightAreaRouteReady(area, now)),
    },
    {
      label: "Not crawl-ready yet",
      disabled: false,
      areas: NIGHT_AREAS.filter((area) => !isNightAreaRouteReady(area, now)),
    },
  ];
}

export function nightAreaPickerCityGroups(groups: readonly NightAreaSelectorGroup[]): Array<{ label: string; areas: NightArea[] }> {
  const cities = new Map<string, NightArea[]>();
  for (const group of groups) {
    for (const area of group.areas) {
      const name = CITIES[area.cityId].displayName;
      const areas = cities.get(name) ?? [];
      areas.push(area);
      cities.set(name, areas);
    }
  }
  return [...cities].map(([label, areas]) => ({ label, areas }));
}

/**
 * The gate splits the Area picker only while some areas pass it and some do
 * not. Until an area earns a review (`coverage()` in lib/nightAreas.ts has no
 * review source), a heading, a suffix and a note would say the same of every
 * area, so the picker lists plain names.
 */
export function nightAreaPickerSplits(groups: readonly NightAreaSelectorGroup[]): boolean {
  return groups.every((group) => group.areas.length > 0);
}

export function nightAreaOptionLabel(area: NightArea, disabled: boolean, split: boolean, now = new Date()): string {
  const city = CITIES[area.cityId].displayName;
  const name = area.cityId !== DEFAULT_CITY_ID && !area.name.toLocaleLowerCase().startsWith(city.toLocaleLowerCase())
    ? `${city}: ${area.name}`
    : area.name;
  return split && (disabled || !isNightAreaRouteReady(area, now)) ? `${name}, not crawl-ready yet` : name;
}
