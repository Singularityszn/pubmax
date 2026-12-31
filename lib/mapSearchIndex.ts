import {
  compactName,
  mapSearchNameThenArea,
  mapSearchPreparedNameTier,
  normaliseMapSearchText,
  prepareMapSearchNames,
  prepareMapSearchQuery,
  type MapSearchNameThenArea,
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
  /** The venue-detail street, kept only where name, kind and area collide and postcodes cannot tell the venues apart. */
  street?: string;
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

const POSTCODE_PATTERN = /\b[A-Z]{1,2}\d[A-Z\d]?(?:\s*\d[A-Z]{2})?\b/gi;

/** The street from a venue-detail address, or undefined when the address names only an area. */
export function mapSearchStreet(address: string | undefined, area: string): string | undefined {
  const parts = (address ?? "").split(",").map((part) => part.trim()).filter(Boolean);
  const start = Math.max(0, parts.findIndex((part) => /^\d/.test(part)));
  const first = /^\d[\d\s-]*[a-z]?$/i.test(parts[start] ?? "") && parts[start + 1]
    ? `${parts[start]} ${parts[start + 1]}` : parts[start];
  if (!first || (!/\d/.test(first) && !mapSearchPostcode(address))) return undefined;
  const street = first.replace(POSTCODE_PATTERN, "").replace(/\s+/g, " ").trim();
  if (!/[a-z]/i.test(street) || street.toLowerCase() === area.toLowerCase()) return undefined;
  return street === street.toLowerCase() ? street.replace(/(^|\s)[a-z]/g, (letter) => letter.toUpperCase()) : street;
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

// These address searches used to reach a second unpriced pin. Keep them on
// the priced venue even when the building is hidden or its shard is absent.
const reviewedAddresses = new Map([
  ["venue-25y8c7", { name: "The Counting House, EC3", local: "The Counting House", street: "Cornhill", postcode: "EC3V 3PD" }],
  ["venue-uor2nt", { name: "The Ship EC3", local: "The Ship", street: "Hart Street", postcode: "EC3R 7NB" }],
  ["venue-1mk5cdp", { name: "The Beehive, Wandsworth", local: "The Beehive", street: "St John's Hill", postcode: "SW11 1TH" }],
]);

function mapVenueNames(venue: MapSearchVenue): string[] {
  const labels = venueSearchNames(venue);
  const address = reviewedAddresses.get(venue.id);
  if (!address || address.name !== venue.name) return labels;
  return [...labels, address.local, `${address.local} ${address.street}`, `${address.local} ${address.postcode}`];
}

/** "the crown hillingdon": a complete name, then the start of a word in its area. */
function namesVenueInArea(splits: readonly MapSearchNameThenArea[], names: readonly string[], area: string): boolean {
  // Every split ends with the last word of the query, so one test rules out most pubs.
  if (!area.includes(splits[splits.length - 1]!.area)) return false;
  for (const split of splits) {
    if (!area.startsWith(split.area) && !area.includes(split.areaWord)) continue;
    for (const name of names) if (compactName(name) === split.name) return true;
  }
  return false;
}

const NAME_IN_AREA_TIER = 3.5;
const FUZZY_NAME_TIER = 4;

/** Lower score wins. */
function matchScore(
  query: MapSearchQuery,
  nameThenArea: readonly MapSearchNameThenArea[],
  names: readonly string[],
  area = "",
  prepared = false,
): number | null {
  const searchNames = prepared ? names : prepareMapSearchNames(names);
  const nameTier = mapSearchPreparedNameTier(searchNames, query);
  if (nameTier !== null && nameTier < FUZZY_NAME_TIER) return nameTier;

  const normalisedArea = prepared ? area : normaliseMapSearchText(area);
  // Many pubs share one name. The area is what tells them apart, so it ranks after a match on the name and before a near miss.
  if (nameThenArea.length > 0 && normalisedArea && namesVenueInArea(nameThenArea, searchNames, normalisedArea)) return NAME_IN_AREA_TIER;
  if (nameTier !== null) return nameTier;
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
  return matchScore(query, mapSearchNameThenArea(query), mapVenueNames(venue), venue.area);
}

/** A complete venue name, optionally followed by a location in the recorded address. */
export function mapSearchNamesVenue(venue: MapSearchVenue, rawQuery: string): boolean {
  const score = mapSearchVenueScore(venue, rawQuery);
  return score === 0 || score === NAME_IN_AREA_TIER;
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
        ...(venue.street ? { street: venue.street } : {}),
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

function mapSearchLabelGroups(venues: readonly MapSearchIndexVenue[]) {
  const key = (venue: MapSearchIndexVenue) =>
    `${venue.cityId}\u0000${mapSearchLabelName(venue.name)}\u0000${venueKindLabel(venue.venueKind)}\u0000${venue.area}`;
  const groups = new Map<string, MapSearchIndexVenue[]>();
  for (const venue of venues) {
    const group = groups.get(key(venue));
    if (group) group.push(venue);
    else groups.set(key(venue), [venue]);
  }
  return new Map(venues.map((venue) => [venue, groups.get(key(venue))!]));
}

function postcodesTellApart(group: readonly MapSearchIndexVenue[]): boolean {
  const postcodes = group.map((venue) => venue.postcode);
  return postcodes.every(Boolean) && new Set(postcodes).size === group.length;
}

/** Venues that share a search label where postcodes repeat or are missing. */
export function mapSearchAmbiguousVenueIds(index: MapSearchIndex): Set<string> {
  const ids = new Set<string>();
  for (const [venue, group] of mapSearchLabelGroups(index.venues)) {
    if (group.length > 1 && !postcodesTellApart(group)) ids.add(venue.id);
  }
  return ids;
}

export function prepareMapSearchIndex(index: MapSearchIndex): MapSearchIndex {
  const groups = mapSearchLabelGroups(index.venues);
  return {
    ...index,
    venues: index.venues.map((venue) => {
      const { postcode, street, ...base } = venue;
      const group = groups.get(venue)!;
      const qualifier = group.length < 2 ? {}
        : street && !postcodesTellApart(group) ? { street }
          : postcode ? { postcode } : {};
      return {
        ...base,
        ...qualifier,
        searchNames: prepareMapSearchNames(mapVenueNames(venue)),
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

  const nameThenArea = mapSearchNameThenArea(query);
  const candidates: Array<{ result: MapSearchIndexResult; score: number }> = [];
  for (const city of index.cities) {
    const score = matchScore(query, nameThenArea, [city.name]);
    if (score !== null) {
      candidates.push({ result: { kind: "city", ...city }, score });
    }
  }
  for (const venue of index.venues) {
    const score = venue.searchNames && venue.searchArea !== undefined
      ? matchScore(query, nameThenArea, venue.searchNames, venue.searchArea, true)
      : matchScore(query, nameThenArea, mapVenueNames(venue), venue.area);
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
