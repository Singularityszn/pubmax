import { CITIES, DEFAULT_CITY_ID, parseCityId, type CityId } from "@/lib/cities";
import { getNightAreasForCity, tryGetNightArea } from "@/lib/nightAreas";
import { isNightAreaSlug, nightAreaCityIdForSlug, type NightAreaSlug } from "@/lib/nightAreaSlugs";
import { venueAreaClaim } from "@/lib/venueTruth";
import type { PlanVenueOption } from "@/lib/planVenueOptions";
import type { NightContext } from "@/lib/nightPlanning";
import { cityIdFromVenueId, isNationalBaseVenueId } from "@/lib/cityVenueIds";
import { nightAreaForPlanIntakePatch, type PlanIntakeDraft } from "@/lib/planIntake";

export function explicitPlanCity(search: string): CityId | null {
  const params = new URLSearchParams(search);
  return nightAreaCityIdForSlug(params.get("to")) ?? parseCityId(params.get("city"));
}

// The hydrated handoff keeps the arrival city after its pub is released.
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
  return nightAreaCityIdForSlug(slug) === city ? slug : null;
}

export function planIntentForCity<T extends { cityId: CityId | null }>(intent: T | null, city: CityId | null): T | null {
  return city && intent?.cityId && city !== intent.cityId ? null : intent;
}

export function planCityHasAreas(city: CityId): boolean {
  return getNightAreasForCity(city).length > 0;
}

export function planRecoveryConflicts(destination: CityId | null, input: {
  cities: Array<CityId | null | undefined>;
  areas: Array<string | null | undefined>;
  intake: PlanIntakeDraft | null | undefined;
  venueIds: string[];
  hasWork: boolean;
}): boolean {
  if (!destination || !input.hasWork) return false;
  const patch = input.intake?.answers.area;
  const patchCity = patch ? tryGetNightArea(nightAreaForPlanIntakePatch(patch))?.cityId ?? DEFAULT_CITY_ID : null;
  const cities = [...input.cities, ...input.areas.map((area) => tryGetNightArea(area)?.cityId), patchCity,
    ...input.venueIds.filter((id) => !isNationalBaseVenueId(id)).map((id) => cityIdFromVenueId(id) ?? DEFAULT_CITY_ID)].filter((city): city is CityId => Boolean(city));
  return (cities.length ? cities : [DEFAULT_CITY_ID]).some((city) => city !== destination);
}

export function venueNightArea(venue: PlanVenueOption | undefined, cityId: CityId): NightContext["nightArea"] {
  if (venue?.lat === undefined || venue.lng === undefined) return null;
  const areas = getNightAreasForCity(cityId);
  const claim = venueAreaClaim({ latitude: venue.lat, longitude: venue.lng }, areas);
  return areas.find((area) => area.slug === claim.area?.slug)?.slug ?? null;
}

export function planComposerVenueIndexPath(cityId?: CityId | null): string {
  return CITIES[cityId ?? DEFAULT_CITY_ID].slimVenuesPath;
}

/** The night area an address asks for, which also decides its city. */
export function explicitPlanArea(search: string): NightAreaSlug | null {
  const area = new URLSearchParams(search).get("to");
  return area && isNightAreaSlug(area) ? area : null;
}

export function replacePlanCityInLocation(city: CityId | null, area: string | null = null): void {
  const url = new URL(window.location.href);
  url.searchParams.delete("to");
  url.searchParams.delete("city");
  if (area) url.searchParams.set("to", area);
  else if (city) url.searchParams.set("city", city);
  window.history.replaceState(window.history.state, "", url);
}

export function planIntakePatchCity(patch: PlanIntakeDraft["answers"]["area"]): CityId | null {
  return patch ? tryGetNightArea(nightAreaForPlanIntakePatch(patch))?.cityId ?? DEFAULT_CITY_ID : null;
}
