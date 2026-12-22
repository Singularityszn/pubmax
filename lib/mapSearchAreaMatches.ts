import { listEnabledCities, type CityId } from "@/lib/cities";
import { formatDistance } from "@/lib/formatDistance";
import { haversineKm } from "@/lib/haversine";
import { LOCALITY_FLY_ZOOM } from "@/lib/mapSearchCamera";
import type { AreaSuggestion, SuggestOrigin } from "@/lib/mapSearchSuggest";
import type { Station } from "@/lib/stationPageStations";
import { stationLabels, stationQuery, stationSlug } from "@/lib/stationSearch";
import { kebabSlug, normalizeSearchText } from "@/lib/textSlug";
import { normaliseUkPlaceQuery, type UkPlace } from "@/lib/ukPlaceSearch";

/** A place further than this belongs to another town. */
const NEARBY_PLACE_KM = 25;

/**
 * Match tier of a query against a set of labels (name + aliases):
 * 0 = whole-label exact, 1 = starts a label or one of its words, 2 = appears
 * inside a label (only for queries of two or more characters, so a single stray
 * key never floods the panel). null = no match.
 */
export function matchTier(labels: readonly string[], query: string): number | null {
  let best: number | null = null;
  for (const label of labels) {
    const hay = normalizeSearchText(label);
    if (!hay) continue;
    if (hay === query) return 0;
    if (hay.startsWith(query) || hay.split(" ").some((word) => word.startsWith(query))) {
      best = best === null ? 1 : Math.min(best, 1);
    } else if (query.length >= 2 && hay.includes(query)) {
      best = best === null ? 2 : Math.min(best, 2);
    }
  }
  return best;
}

export function distanceKmFrom(origin: [number, number], point: [number, number]): number {
  if (![origin[0], origin[1], point[0], point[1]].every(Number.isFinite)) return Number.NaN;
  return haversineKm(origin, point);
}

/** Show a distance only when the viewer's position is known. */
export function formatSuggestDistance(km: number, origin: SuggestOrigin): string {
  if (origin !== "user" || !Number.isFinite(km) || km < 0) return "";
  if (km < 0.1) return "right here";
  return formatDistance(km * 1000, {
    roundToMetres: 1,
    metres: (metres) => `${metres} m away`,
    kilometres: (kilometres) => `${kilometres.toFixed(1)} km away`,
  });
}

export function appendStationMatches(
  areaMatches: { tier: number; suggestion: AreaSuggestion }[],
  stations: readonly Station[],
  query: string,
  originPoint: [number, number],
  origin: SuggestOrigin,
) {
  const matches: { tier: number; suggestion: AreaSuggestion }[] = [];
  const seen = new Set<string>();
  const { needle } = stationQuery(query);
  if (!needle) return;
  for (const station of stations) {
    const name = / station$/i.test(station.name) ? station.name : `${station.name} station`;
    const tier = matchTier(stationLabels(station.name), needle);
    if (tier === null || !Number.isFinite(station.lng) || !Number.isFinite(station.lat)) continue;
    const slug = `station:${kebabSlug(station.name)}`;
    const key = `${slug}:${station.lat},${station.lng}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const center: [number, number] = [station.lng, station.lat];
    const distanceKm = distanceKmFrom(originPoint, center);
    matches.push({
      tier,
      suggestion: {
        key, kind: "locality", slug, name, center, distanceKm,
        ...(tier === 0 ? { stationGuide: { name, slug: stationSlug(station.name) } } : {}),
        contextLabel: Number.isFinite(station.zone) ? `Station · Zone ${station.zone}` : "Station",
        areaNewsArea: "",
        flyZoom: LOCALITY_FLY_ZOOM,
        distanceLabel: formatSuggestDistance(distanceKm, origin),
        coverage: null,
      },
    });
  }
  // An exact station beats an area alias (Clapham Junction is also an
  // alias for Clapham). Keep exact area names and all other ranks intact.
  if (matches.some((match) => match.tier === 0)) {
    for (const match of areaMatches) {
      if (match.tier === 0 && normalizeSearchText(match.suggestion.name) !== query) match.tier = 0.5;
    }
  }
  areaMatches.push(...matches);
}

/**
 * Only London has a locality list. Elsewhere the nearest national place named
 * exactly what was typed is the area the reader means: Didsbury, not The Didsbury.
 * Returns that place, so the UK places group can leave out it alone and keep its namesakes.
 */
export function appendNearbyPlaceMatch(
  areaMatches: { tier: number; suggestion: AreaSuggestion }[],
  { cityId, places, query, mapCenter, originPoint, origin }: {
    cityId: CityId;
    places: readonly UkPlace[];
    query: string;
    mapCenter: [number, number];
    originPoint: [number, number];
    origin: SuggestOrigin;
  },
): UkPlace | null {
  if (cityId === "london" || !query || areaMatches.some((match) => match.tier === 0)) return null;
  const typed = normaliseUkPlaceQuery(query);
  // One of our own cities already has a row that opens its map.
  if (listEnabledCities().some((city) => normaliseUkPlaceQuery(city.displayName) === typed)) return null;
  let nearest: { place: UkPlace; km: number } | null = null;
  for (const place of places) {
    if (place.search !== typed) continue;
    const km = distanceKmFrom(mapCenter, [place.lng, place.lat]);
    if (km <= NEARBY_PLACE_KM && (!nearest || km < nearest.km)) nearest = { place, km };
  }
  if (!nearest) return null;
  const { name, lat, lng } = nearest.place;
  const slug = `locality:${kebabSlug(name)}`;
  const distanceKm = distanceKmFrom(originPoint, [lng, lat]);
  areaMatches.push({
    tier: 0,
    suggestion: {
      key: slug, kind: "locality", slug, name, center: [lng, lat], distanceKm,
      contextLabel: "",
      areaNewsArea: "",
      flyZoom: LOCALITY_FLY_ZOOM,
      distanceLabel: formatSuggestDistance(distanceKm, origin),
      coverage: null,
    },
  });
  return nearest.place;
}
