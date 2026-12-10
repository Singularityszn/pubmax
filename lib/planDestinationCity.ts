import { DEFAULT_CITY_ID, parseCityId, type CityId } from "@/lib/cities";
import { getNightAreasForCity, tryGetNightArea } from "@/lib/nightAreas";

export function explicitPlanCity(search: string): CityId | null {
  const params = new URLSearchParams(search);
  return tryGetNightArea(params.get("to"))?.cityId ?? parseCityId(params.get("city"));
}

export function planBuilderCity(input: {
  selected: CityId | null;
  destination: CityId | null;
  manual: CityId | null;
  handoff: CityId | null | undefined;
  draft: CityId | null | undefined;
}): CityId {
  return input.selected ?? input.destination ?? input.manual ?? input.handoff ?? input.draft ?? DEFAULT_CITY_ID;
}

export function matchingPlanArea(slug: string | null, city: CityId): string | null {
  return tryGetNightArea(slug)?.cityId === city ? slug : null;
}

export function planIntentForCity<T extends { cityId: CityId | null }>(intent: T | null, city: CityId | null): T | null {
  return city && intent?.cityId && city !== intent.cityId ? null : intent;
}

export function planCityHasAreas(city: CityId): boolean {
  return getNightAreasForCity(city).length > 0;
}
