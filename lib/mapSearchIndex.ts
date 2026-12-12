import {
  mapSearchNameTierForQuery,
  mapSearchPreparedNameTier,
  normaliseMapSearchText,
  prepareMapSearchNames,
  prepareMapSearchQuery,
  type MapSearchQuery,
} from "@/lib/mapSearchNameMatch";
export { mapSearchNameTier } from "@/lib/mapSearchNameMatch";
import type { CityId } from "@/lib/cities";
import type { VenueKind } from "@/lib/venues";
import { isVerifiedClosedCuratedVenue } from "@/lib/verifiedClosedPubs";
import { venueSearchNames } from "@/lib/venueSearchNames.mjs";
import { isPubVenueKind, venueKindLabel } from "@/lib/venueKindFilters";

type MapSearchCity = {
  id: CityId;
  name: string;
};

export type MapSearchCityInput = {
  id: CityId;
  displayName: string;
};

type MapSearchVenue = {
  id: string;
  name: string;
  /** The dataset's own name when it carries an operator suffix; matched, never shown. */
  sourceName?: string;
  area: string;
  venueKind?: VenueKind;
  /** A listed pint price, never a restaurant or cocktail anchor. */
  pintPrice?: number;
  hasPintPrice?: boolean;
  priceObservedAt?: string;
  searchNames?: string[];
  searchArea?: string;
  postcode?: string;
};

export type MapSearchPack = {
  cityId: CityId;
  venues: readonly MapSearchVenue[];
};

export type MapSearchIndex = {
  cities: readonly MapSearchCity[];
  venues: readonly MapSearchIndexVenue[];
};

type MapSearchIndexVenue = MapSearchVenue & {
  cityId: CityId;
};

export type MapSearchIndexResult =
  | MapSearchCityResult
  | MapSearchVenueResult;

export function mapSearchPostcode(searchText: string | undefined): string | undefined {
  if (!searchText) return undefined;
  const match = searchText.match(/\b([A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2})\b/i);
  const postcode = match?.[1];
  return postcode ? postcode.replace(/\s+/g, " ").toUpperCase() : undefined;
}

type MapSearchCityResult = {
  kind: "city";
  id: CityId;
  name: string;
};

type MapSearchVenueResult = MapSearchIndexVenue & {
  kind: "venue";
};

const DEFAULT_RESULT_LIMIT = 12;

/** Lower score wins. */
function matchScore(query: MapSearchQuery, names: readonly string[], area = "", prepared = false): number | null {
  const nameTier = prepared ? mapSearchPreparedNameTier(names, query) : mapSearchNameTierForQuery(names, query);
  if (nameTier !== null) return nameTier;

  const normalisedArea = prepared ? area : normaliseMapSearchText(area);
  if (normalisedArea) {
    if (normalisedArea === query.text) return 5;
    if (normalisedArea.startsWith(query.text)) return 6;
    if (query.wordPrefix !== null && normalisedArea.includes(query.wordPrefix)) return 7;
    if (normalisedArea.includes(query.text)) return 8;
  }
  return null;
}

export function mapSearchVenueScore(venue: MapSearchVenue, rawQuery: string): number | null {
  const query = prepareMapSearchQuery(rawQuery);
  if (!query) return null;
  return matchScore(query, venueSearchNames(venue), venue.area);
}

export function mapSearchPintRank(kind: VenueKind | undefined, price: number | null | undefined, hasPintPrice = false): number {
  if (!isPubVenueKind(kind)) return 2;
  return hasPintPrice || (typeof price === "number" && Number.isFinite(price) && price > 0) ? 0 : 1;
}

export function buildMapSearchIndex(
  cities: readonly MapSearchCityInput[],
  packs: readonly MapSearchPack[],
): MapSearchIndex {
  const knownCities = new Set(cities.map((city) => city.id));
  const venues: MapSearchIndexVenue[] = [];

  for (const pack of packs) {
    if (!knownCities.has(pack.cityId)) continue;
    for (const venue of pack.venues) {
      if (!venue.id || !venue.name || isVerifiedClosedCuratedVenue(venue.id)) continue;
      venues.push({
        id: venue.id,
        name: venue.name,
        ...(venue.sourceName ? { sourceName: venue.sourceName } : {}),
        area: venue.area ?? "",
        ...(venue.postcode ? { postcode: venue.postcode } : {}),
        ...(venue.venueKind !== undefined ? { venueKind: venue.venueKind } : {}),
        ...(venue.pintPrice !== undefined ? { pintPrice: venue.pintPrice } : {}),
        ...(venue.hasPintPrice ? { hasPintPrice: true } : {}),
        ...(venue.priceObservedAt ? { priceObservedAt: venue.priceObservedAt } : {}),
        cityId: pack.cityId,
      });
    }
  }

  return {
    cities: cities.map(({ id, displayName }) => ({ id, name: displayName })),
    venues,
  };
}

export function mapSearchLabelName(name: string): string {
  return name.toLocaleLowerCase("en-GB");
}

export function prepareMapSearchIndex(index: MapSearchIndex): MapSearchIndex {
  const labelKey = (venue: MapSearchIndexVenue) =>
    `${venue.cityId}\u0000${mapSearchLabelName(venue.name)}\u0000${venueKindLabel(venue.venueKind)}\u0000${venue.area}`;
  const counts = new Map<string, number>();
  for (const venue of index.venues) {
    const key = labelKey(venue);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return {
    ...index,
    venues: index.venues.map((venue) => {
      const { postcode, ...base } = venue;
      return {
        ...base,
        ...((counts.get(labelKey(venue)) ?? 0) > 1 && postcode ? { postcode } : {}),
        searchNames: prepareMapSearchNames(venueSearchNames(venue)),
        searchArea: normaliseMapSearchText(venue.area),
      };
    }),
  };
}

export function searchMapSearchIndex(
  index: MapSearchIndex,
  rawQuery: string,
  limit = DEFAULT_RESULT_LIMIT,
  options?: { preferPints: boolean; pintRankByVenueId?: ReadonlyMap<string, number> },
): MapSearchIndexResult[] {
  const query = prepareMapSearchQuery(rawQuery);
  if (!query || limit <= 0) return [];

  const candidates: Array<{ result: MapSearchIndexResult; score: number }> = [];
  for (const city of index.cities) {
    const score = matchScore(query, [city.name]);
    if (score !== null) {
      candidates.push({ result: { kind: "city", ...city }, score });
    }
  }
  for (const venue of index.venues) {
    const score = venue.searchNames && venue.searchArea !== undefined
      ? matchScore(query, venue.searchNames, venue.searchArea, true)
      : matchScore(query, venueSearchNames(venue), venue.area);
    if (score !== null) {
      candidates.push({ result: { kind: "venue", ...venue }, score });
    }
  }

  return candidates
    .sort((left, right) => {
      if (left.score !== right.score) return left.score - right.score;
      if (left.result.kind !== right.result.kind) {
        return left.result.kind === "city" ? -1 : 1;
      }
      if (options?.preferPints && left.result.kind === "venue" && right.result.kind === "venue") {
        const leftRank = options.pintRankByVenueId?.get(left.result.id) ??
          mapSearchPintRank(left.result.venueKind, left.result.pintPrice, left.result.hasPintPrice);
        const rightRank = options.pintRankByVenueId?.get(right.result.id) ??
          mapSearchPintRank(right.result.venueKind, right.result.pintPrice, right.result.hasPintPrice);
        const difference = leftRank - rightRank;
        if (difference !== 0) return difference;
      }
      return left.result.name.localeCompare(right.result.name, "en-GB");
    })
    .slice(0, limit)
    .map(({ result }) => result);
}
