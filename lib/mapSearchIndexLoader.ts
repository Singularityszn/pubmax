import { listEnabledCities, type CityId } from "@/lib/cities";
import {
  buildMapSearchIndex,
  mapSearchPostcode,
  mapSearchPintRank,
  type MapSearchIndex,
  type MapSearchPack,
} from "@/lib/mapSearchIndex";
import {
  readSurfaceSnapshot,
  writeSurfaceSnapshot,
} from "@/lib/surfaceDataCache";
import {
  loadSlimVenuesForCityResult,
  type SlimVenue,
  type SlimVenueLoadResult,
} from "@/lib/venuesSlim";
import { MAP_DATA_REVISION } from "@/lib/mapDataRevision";
import type { Venue } from "@/lib/venues";
import { venueAreaLabel } from "@/lib/venueDisplay";

// v3: venue names lost their operator suffix and carry `sourceName` for search.
// v4: a v3 snapshot could hold the current city as only the shards the map had
// loaded around the opening viewport, so it is not trusted.
// v5: preserve venue kinds so an indexed bar or restaurant names itself.
// v6 carries pint evidence so unloaded pubs use the same ranking as map shards.
// v7 refreshes the venue identities and locations used to join the base map.
// v10 refreshes postcode qualifiers for names that differ only by case.
// v11 adds street qualifiers where postcodes repeat or are missing.
// v12 keeps reviewed street searches when the map hides a duplicate pin.
const SEARCH_INDEX_CACHE_KEY = "map-search-index:v12";
const SEARCH_INDEX_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const SEARCH_INDEX_TIMEOUT_MS = 4000;
// Even if the index alone stays unreachable, give the packs another chance.
const PACK_RECHECK_MS = 15_000;
const NO_RESPONSE = Symbol("no response");
const failedReads = new WeakMap<MapSearchIndex, { cityId?: CityId; retryAt: number }>();

let cachedIndex: MapSearchIndex | null = null;
let pendingIndex: Promise<MapSearchIndex> | null = null;

function isCompactIndex(
  value: unknown,
  expectedCities: readonly { id: CityId; displayName: string }[],
): value is MapSearchIndex {
  if (!value || typeof value !== "object") return false;
  const candidate = value as { cities?: unknown; venues?: unknown };
  const candidateCities = Array.isArray(candidate.cities)
    ? candidate.cities
    : null;
  const cityListMatches =
    candidateCities !== null &&
    candidateCities.length === expectedCities.length &&
    expectedCities.every((expected) =>
      candidateCities.some(
        (city) =>
          city &&
          typeof city === "object" &&
          (city as { id?: unknown }).id === expected.id &&
          (city as { name?: unknown }).name === expected.displayName,
      ),
    );
  return (
    cityListMatches &&
    Array.isArray(candidate.cities) &&
    candidate.cities.every(
      (city) =>
        city &&
        typeof city === "object" &&
        typeof (city as { id?: unknown }).id === "string" &&
        typeof (city as { name?: unknown }).name === "string",
    ) &&
    Array.isArray(candidate.venues) &&
    candidate.venues.every(
      (venue) =>
        venue &&
        typeof venue === "object" &&
        typeof (venue as { id?: unknown }).id === "string" &&
        typeof (venue as { name?: unknown }).name === "string" &&
        typeof (venue as { area?: unknown }).area === "string" &&
        typeof (venue as { cityId?: unknown }).cityId === "string" &&
        ((venue as { postcode?: unknown }).postcode === undefined || typeof (venue as { postcode?: unknown }).postcode === "string") &&
        ((venue as { street?: unknown }).street === undefined || typeof (venue as { street?: unknown }).street === "string") &&
        ((venue as { searchNames?: unknown }).searchNames === undefined ||
          (Array.isArray((venue as { searchNames?: unknown }).searchNames) &&
            (venue as { searchNames: unknown[] }).searchNames.every((name) => typeof name === "string"))) &&
        ((venue as { searchArea?: unknown }).searchArea === undefined ||
          typeof (venue as { searchArea?: unknown }).searchArea === "string") &&
        ((venue as { hasPintPrice?: unknown }).hasPintPrice === undefined || typeof (venue as { hasPintPrice?: unknown }).hasPintPrice === "boolean") &&
        ((venue as { pintPrice?: unknown }).pintPrice === undefined ||
          (typeof (venue as { pintPrice?: unknown }).pintPrice === "number" &&
            Number.isFinite((venue as { pintPrice: number }).pintPrice) &&
            (venue as { pintPrice: number }).pintPrice > 0)),
    )
  );
}

function packFromSlim(cityId: CityId, venues: readonly SlimVenue[]): MapSearchPack {
  return {
    cityId,
    venues: venues.map((venue) => ({
      id: venue.id,
      name: venue.name,
      ...(venue.sourceName ? { sourceName: venue.sourceName } : {}),
      area: venueAreaLabel({ locality: venue.locality, primaryBorough: venue.borough }),
      ...(mapSearchPostcode(venue.filterHints?.searchText) ? { postcode: mapSearchPostcode(venue.filterHints?.searchText) } : {}),
      ...(venue.kind !== undefined ? { venueKind: venue.kind } : {}),
      ...(venue.priceObservedAt ? { priceObservedAt: venue.priceObservedAt } : {}),
      ...(mapSearchPintRank(venue.kind, venue.cheapestPrice) === 0
        ? { pintPrice: venue.cheapestPrice! } : {}),
    })),
  };
}

/**
 * The map reads only the shards around its viewport, so the venues it holds are
 * a slice of the city. The index answers for the whole city from its full pack,
 * and keeps any held venue the pack lacks.
 */
function packWithCurrentVenues(
  pack: MapSearchPack,
  venues: readonly (Pick<Venue, "id" | "name" | "sourceName" | "primaryBorough" | "locality" | "kind" | "filterHints"> &
    Partial<Pick<Venue, "cheapestPrice" | "latestContributorPrice">>)[],
): MapSearchPack {
  const packIds = new Set(pack.venues.map((venue) => venue.id));
  return {
    cityId: pack.cityId,
    venues: [
      ...pack.venues,
      ...venues
        .filter((venue) => !packIds.has(venue.id))
        .map((venue) => ({
          id: venue.id,
          name: venue.name,
          ...(venue.sourceName ? { sourceName: venue.sourceName } : {}),
          area: venueAreaLabel(venue),
          ...(mapSearchPostcode(venue.filterHints?.searchText) ? { postcode: mapSearchPostcode(venue.filterHints?.searchText) } : {}),
          ...(venue.kind !== undefined ? { venueKind: venue.kind } : {}),
          ...(mapSearchPintRank(venue.kind, venue.latestContributorPrice ?? venue.cheapestPrice) === 0
            ? { pintPrice: (venue.latestContributorPrice ?? venue.cheapestPrice)! } : {}),
        })),
    ],
  };
}

function loadCityPack(cityId: CityId): Promise<SlimVenueLoadResult | null> {
  return loadSlimVenuesForCityResult(cityId).catch((error) =>
    error instanceof TypeError ? null : { rows: [], status: "unavailable" as const },
  );
}

export type MapSearchIndexLoadOptions = {
  /** Only a keystroke can reuse the last failed read. Focus and Retry always check the packs. */
  typingAfter?: MapSearchIndex | null;
  currentCityId?: CityId;
  currentVenues?: readonly (Pick<Venue, "id" | "name" | "sourceName" | "primaryBorough" | "locality" | "kind" | "filterHints"> &
    Partial<Pick<Venue, "cheapestPrice" | "latestContributorPrice">>)[];
};

/** Whether the index answers for every city, so a caller need not ask again. */
export function isCompleteMapSearchIndex(index: MapSearchIndex): boolean {
  return index === cachedIndex;
}

export function loadMapSearchIndex(
  options: MapSearchIndexLoadOptions = {},
): Promise<MapSearchIndex> {
  if (cachedIndex) return Promise.resolve(cachedIndex);
  if (pendingIndex) return pendingIndex;

  const cities = listEnabledCities();
  const snapshot = readSurfaceSnapshot<MapSearchIndex>(
    SEARCH_INDEX_CACHE_KEY,
    SEARCH_INDEX_MAX_AGE_MS,
  );
  if (isCompactIndex(snapshot, cities)) {
    cachedIndex = snapshot;
    return Promise.resolve(snapshot);
  }

  const pending = (async () => {
    const controller = new AbortController();
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let expired = false;
    let expire: () => void = () => {};
    const stalled = new Promise<null>((resolve) => {
      expire = () => {
        expired = true;
        controller.abort();
        resolve(null);
      };
    });
    const resetTimeout = () => {
      if (expired) return;
      clearTimeout(timeout);
      timeout = setTimeout(expire, SEARCH_INDEX_TIMEOUT_MS);
    };
    resetTimeout();
    const prebuilt: unknown = await Promise.race([
      fetch(`/data/map-search-index.json?v=${encodeURIComponent(MAP_DATA_REVISION)}`, { signal: controller.signal })
        .then(async (response) => {
          if (!response.ok || !response.body) return null;
          resetTimeout();
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let body = "";
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value.length > 0) resetTimeout();
            body += decoder.decode(value, { stream: true });
          }
          return JSON.parse(body + decoder.decode());
        }, (error) => error instanceof TypeError ? NO_RESPONSE : null)
        .catch(() => null),
      stalled,
    ]).finally(() => clearTimeout(timeout));
    if (isCompactIndex(prebuilt, cities)) {
      const cityId = options.currentCityId;
      const current = cityId && options.currentVenues
        ? packWithCurrentVenues({ cityId, venues: prebuilt.venues.filter((venue) => venue.cityId === cityId) }, options.currentVenues)
        : null;
      const knownIds = new Set(prebuilt.venues.map((venue) => venue.id));
      const additions = current?.venues.filter((venue) => !knownIds.has(venue.id)) ?? [];
      const index = current ? {
        ...prebuilt,
        venues: [...prebuilt.venues, ...additions.map((venue) => ({ ...venue, cityId: current.cityId }))],
      } : prebuilt;
      cachedIndex = index;
      writeSurfaceSnapshot(SEARCH_INDEX_CACHE_KEY, index);
      return index;
    }

    // Let the first fallback read every offline mirror. Only a second transport
    // failure can skip those same packs. Any HTTP reply restores normal failover.
    const previous = options.typingAfter;
    if (prebuilt === NO_RESPONSE && previous) {
      const failed = failedReads.get(previous);
      if (failed && failed.cityId === options.currentCityId && failed.retryAt > performance.now()) return previous;
    }

    const loaded = await Promise.all(cities.map(async (city) => {
      const result = await loadCityPack(city.id);
      const pack = packFromSlim(city.id, result?.rows ?? []);
      return {
        complete: result?.status === "ready",
        unreachable: result === null,
        pack: city.id === options.currentCityId && options.currentVenues
          ? packWithCurrentVenues(pack, options.currentVenues)
          : pack,
      };
    }));
    const index = buildMapSearchIndex(
      cities.map((city) => ({ id: city.id, displayName: city.displayName })),
      loaded.map(({ pack }) => pack),
    );
    if (loaded.every(({ complete }) => complete)) {
      cachedIndex = index;
      writeSurfaceSnapshot(SEARCH_INDEX_CACHE_KEY, index);
    } else if (prebuilt === NO_RESPONSE && loaded.every(({ unreachable }) => unreachable)) {
      failedReads.set(index, { cityId: options.currentCityId, retryAt: performance.now() + PACK_RECHECK_MS });
    }
    return index;
  })().finally(() => {
    pendingIndex = null;
  });

  pendingIndex = pending;
  return pending;
}
