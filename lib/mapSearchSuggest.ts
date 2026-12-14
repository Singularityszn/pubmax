// Pure derivations behind the map search suggestions popup — the as-you-type
// panel under the map's search input that names matching AREAS and PUBS.
//
// Shared venue-name relevance and pint priority live in lib/mapSearchIndex.ts.
// This module adds area, place and distance suggestions for the React shell in
// components/map/MapSearchSuggest.tsx. No fs, serverEnv or route imports, so the
// client can import these models and unit tests need no DOM.

import { formatDistance } from "@/lib/formatDistance";
import { LOCALITY_FLY_ZOOM } from "@/lib/mapSearchCamera";
export { LOCALITY_FLY_ZOOM } from "@/lib/mapSearchCamera";
import {
  areaCoverageLabel,
  type AreaCoverageLabel,
  type AreaElsewhereOption,
} from "@/lib/areaButton";
import { slugifyBorough } from "@/lib/boroughs";
import { formatGbp } from "@/lib/formatGbp";
import { listEnabledCities, type CityId } from "@/lib/cities";
import { buildCityChooserSearchResults } from "@/lib/cityChooserSearch";
import { haversineKm } from "@/lib/haversine";
import type { Locality } from "@/lib/localities";
import { getNightAreasForCity } from "@/lib/nightAreas";
import {
  UK_PLACE_MAP_ZOOM,
  type UkPlace,
} from "@/lib/ukPlaceSearch";
import type { Venue, VenueKind } from "@/lib/venues";
import {
  compactVenueAnchor,
  type CompactVenueAnchor,
} from "@/lib/venueAnchorPresentation";
import {
  isPubVenue,
  venueKindLabel,
} from "@/lib/venueKindFilters";
import { venueAreaLabel } from "@/lib/venueDisplay";
import {
  searchUkBasePubsByName,
  SUGGEST_UK_BASE_PUB_LIMIT,
  type UkBasePubSuggestion,
} from "@/lib/ukBasePubSearch";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { kebabSlug, normalizeSearchText } from "@/lib/textSlug";
import { venueSearchNames } from "@/lib/venueSearchNames.mjs";
import { mapSearchLabelName, mapSearchNameTier, mapSearchPintRank, mapSearchPostcode, mapSearchVenueScore, type MapSearchIndex, type MapSearchIndexResult } from "@/lib/mapSearchIndex";
import { placeNameTier, prepareMapSearchQuery } from "@/lib/mapSearchNameMatch";

export type { UkBasePubSuggestion };
export { UK_BASE_SEARCH_GROUP_LABEL } from "@/lib/ukBasePubSearch";

/** How many pub name-matches the panel shows at most. Kept tight so the popup
 *  stays scannable on a phone; the map itself already narrows to every match. */
export const SUGGEST_PUB_LIMIT = 6;
/** Cap on the Areas group while a query is being typed. */
const SUGGEST_AREA_LIMIT = 6;
/** Cap on the "nearby areas" shown on an empty query (taste-first, minimal). */
const SUGGEST_EMPTY_AREA_LIMIT = 5;
/** Cap on UK place matches from the national gazetteer. */
const SUGGEST_PLACE_LIMIT = 6;

/** Visible group head for national place rows in MapSearchSuggest. */
export const UK_PLACE_SEARCH_GROUP_LABEL = "UK places";

/**
 * When a typed query matches venues, those rows lead the panel. An area that
 * shares a stem ("Blackfriars") must not sit above the pub ("The Blackfriar").
 */
export function mapSearchVenuesLeadAreas(input: {
  query: string;
  pubCount: number;
  indexedVenueCount?: number;
  /** The top area is named exactly what was typed. */
  exactArea?: boolean;
  /** The name of the venue row that would lead. */
  topVenueName?: string;
}): boolean {
  // "Clapham" means the place, not The Clapham North. Enter takes the top row,
  // so the area leads unless a venue carries that exact name too.
  if (input.exactArea && !(input.topVenueName && mapSearchNameTier([input.topVenueName], input.query) === 0)) {
    return false;
  }
  return (
    input.query.trim().length > 0 &&
    (input.pubCount > 0 || (input.indexedVenueCount ?? 0) > 0)
  );
}

/** Where the row distances are measured from — decides the honest label. */
export type SuggestOrigin = "user" | "map-centre";

export type AreaSuggestion = {
  /** Stable React key + fly identity ("area:shoreditch" / "locality:willesden"
   *  / "borough:hackney"). */
  key: string;
  kind: "area" | "locality" | "borough";
  slug: string;
  name: string;
  /** A quiet second-line hint — the borough for a locality; "" otherwise. */
  contextLabel: string;
  /** Canonical Night Area or borough slug for context surfaces such as Area news. */
  areaNewsArea: string;
  /** [lng, lat] the map flies to — GeoJSON order, matching the camera helpers. */
  center: [number, number];
  /** Camera zoom the fly should use; undefined lets the caller keep its default. */
  flyZoom?: number;
  distanceKm: number;
  /** Distance from the viewer, or an empty string when location is unknown. */
  distanceLabel: string;
  /** Honest coverage for a modelled area; null for a locality or a plain
   *  borough (a locality is a place, not a coverage promise). The row never
   *  prints it: it rides the pick to the area sheet, which is where a reader
   *  asks about planning. */
  coverage: AreaCoverageLabel;
};

/** A station the search can fly to. Same shape lib/stationPages.ts publishes;
 *  passed in (lazy-loaded by the shell) so the station data never rides the
 *  map's first paint. */
export type MapSearchStation = {
  name: string;
  lat: number;
  lng: number;
  zone: number;
};

export type MapSearchAreaOption = AreaElsewhereOption & {
  /** Canonical Night Area or borough slug for context surfaces such as Area news. */
  areaNewsArea: string;
};

export type PubSuggestion = {
  id: string;
  name: string;
  kind?: VenueKind;
  typeLabel: string;
  /** The pub's neighbourhood, with borough fallback, for a quiet second-line hint. */
  boroughLabel: string;
  /** "£5.20" verified cheapest, or null when nothing is priced yet. */
  priceLabel: string | null;
  anchor: CompactVenueAnchor | null;
  distanceKm: number;
  distanceLabel: string;
};

export type MapSearchVenueSuggestion =
  | { type: "pub"; item: PubSuggestion }
  | { type: "indexedVenue"; item: Extract<MapSearchIndexResult, { kind: "venue" }> };

function mapSearchVenueLabelKey(
  entry: MapSearchVenueSuggestion,
  cityId: CityId,
  cities: readonly { id: CityId; name: string }[],
): string {
  if (entry.type === "indexedVenue") {
    const item = entry.item;
    const cityName = cities.find((city) => city.id === item.cityId)?.name;
    const location = item.cityId === cityId
      ? item.area
      : item.area && item.area !== cityName ? `${item.area} · ${cityName ?? ""}`.trim() : item.area || cityName;
    return `${mapSearchLabelName(item.name)}\u0000${venueKindLabel(item.venueKind)}\u0000${location ?? ""}`;
  }
  const item = entry.item;
  return `${mapSearchLabelName(item.name)}\u0000${item.typeLabel}\u0000${item.boroughLabel ?? ""}`;
}

export function mapSearchDuplicateVenueLabelKeys(
  entries: readonly MapSearchVenueSuggestion[],
  cityId: CityId,
  cities: readonly { id: CityId; name: string }[],
): ReadonlySet<string> {
  const counts = new Map<string, number>();
  for (const entry of entries) {
    const key = mapSearchVenueLabelKey(entry, cityId, cities);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return new Set([...counts].filter(([, count]) => count > 1).map(([key]) => key));
}

/** The street or postcode that tells a venue apart from others with the same label. */
export function mapSearchDuplicateVenueQualifier(
  entry: MapSearchVenueSuggestion,
  duplicateLabels: ReadonlySet<string>,
  cityId: CityId,
  cities: readonly { id: CityId; name: string }[],
  venues: readonly Venue[],
  indexedVenues: MapSearchIndex["venues"] = [],
): string | undefined {
  if (!duplicateLabels.has(mapSearchVenueLabelKey(entry, cityId, cities))) return undefined;
  const indexed = entry.type === "indexedVenue" ? entry.item : indexedVenues.find((candidate) => candidate.id === entry.item.id);
  if (indexed?.street || indexed?.postcode) return indexed.street ?? indexed.postcode;
  if (entry.type === "indexedVenue") return undefined;
  const venue = venues.find((candidate) => candidate.id === entry.item.id);
  return mapSearchPostcode(venue?.address) ?? mapSearchPostcode(venue?.filterHints?.searchText);
}

/** Rank the current city's loaded and indexed rows before rendering or keyboard navigation. */
export function mergeMapSearchVenueSuggestions(input: {
  query: string;
  drinkCategory?: string;
  venues: readonly Venue[];
  pubs: readonly PubSuggestion[];
  indexedVenues: readonly Extract<MapSearchIndexResult, { kind: "venue" }>[];
}): MapSearchVenueSuggestion[] {
  const loaded = new Map(input.venues.map((venue) => [venue.id, venue]));
  const rows: MapSearchVenueSuggestion[] = [
    ...input.pubs.map((item) => ({ type: "pub" as const, item })),
    ...input.indexedVenues.map((item) => ({ type: "indexedVenue" as const, item })),
  ];
  const preferPints = !input.drinkCategory || input.drinkCategory === "beer";
  const rank = (row: MapSearchVenueSuggestion) => {
    const venue = loaded.get(row.item.id);
    const record = row.type === "indexedVenue" ? row.item : {
      id: row.item.id, name: row.item.name, sourceName: venue?.sourceName,
      area: row.item.boroughLabel,
    };
    const nameTier = mapSearchNameTier(venueSearchNames(record), input.query);
    return {
      score: preferPints
        ? mapSearchVenueScore(record, input.query) ?? Number.MAX_SAFE_INTEGER
        : nameTier ?? 5,
      pint: venue
        ? mapSearchPintRank(venue.kind, mapSearchVerifiedPrice(venue))
        : row.type === "indexedVenue"
          ? mapSearchPintRank(row.item.venueKind, row.item.pintPrice, row.item.hasPintPrice)
          : mapSearchPintRank(row.item.kind, null),
    };
  };
  return rows.map((row, index) => ({ row, index, ...rank(row) }))
    .sort((a, b) => a.score - b.score || (preferPints ? a.pint - b.pint : 0) || a.index - b.index)
    .map(({ row }) => row);
}

/**
 * A UK place from the national gazetteer (public/data/uk_base/places.json).
 * Uses the same arrival hrefs as buildCityChooserSearchResults so an uncovered pick lands the
 * UkPlaceArrivalBanner, and a place inside a curated pack opens that city map.
 */
export type PlaceSuggestion = {
  key: string;
  name: string;
  /** Postcode area for an uncovered place; "" for a curated city-guide row. */
  contextLabel: string;
  description: string;
  href: string;
  placeKind: "curated" | "uncovered";
  /** Set for curated rows so the shell can fly in-place when already there. */
  cityId?: CityId;
  /** [lng, lat] fly target when staying on the current city map. */
  center: [number, number];
  flyZoom: number;
  distanceKm: number;
  distanceLabel: string;
};

export type MapSearchSuggestions = {
  origin: SuggestOrigin;
  /** The normalised query these suggestions answer. */
  query: string;
  areas: AreaSuggestion[];
  pubs: PubSuggestion[];
  places: PlaceSuggestion[];
  /**
   * Resident UK base pubs matching the query. Empty when no shards are loaded
   * or the query is empty — never a country-wide scan.
   */
  ukBasePubs: UkBasePubSuggestion[];
  hasResults: boolean;
  isEmptyQuery: boolean;
  /** The top area is named exactly what was typed (see mapSearchVenuesLeadAreas). */
  exactArea: boolean;
};

export type MapSearchSuggestInput = {
  cityId: CityId;
  query: string;
  venues: Venue[];
  /** The selected drink category. The resting map uses the pint lane. */
  drinkCategory?: string;
  /** The Greater London locality gazetteer (public/data/london_localities.json).
   *  Optional + defaults to []: a non-London city, or a fetch that hasn't
   *  landed yet, simply falls back to the modelled areas + boroughs. */
  localities?: Locality[];
  /**
   * London stations (lib/stationPages.ts set), lazy-loaded by the shell on
   * first typed query. Optional + defaults to []: before it lands, or off
   * London, the panel answers with areas and pubs as before.
   */
  stations?: readonly MapSearchStation[];
  /**
   * National UK place index (lazy-loaded). Optional + defaults to []: until
   * places.json lands, the panel keeps answering with local areas and pubs.
   */
  places?: readonly UkPlace[];
  /**
   * UK base pubs currently resident from useUkBaseStreaming. Optional +
   * defaults to []: below the zoom gate, or before the first shard lands, the
   * base group simply does not appear. Never the full 38k pack.
   */
  ukBasePubs?: readonly UkBasePub[];
  indexedVenueIds?: readonly string[];
  /**
   * When false, skip modelled areas / localities / boroughs / pubs. Used on a
   * limited-coverage UK place arrival where the city pack is emptied and the
   * national gazetteer is what can still answer.
   */
  includeLocalResults?: boolean;
  /** The viewer's GPS position when Near me granted it; else null. */
  userLocation: { lat: number; lng: number } | null;
  /** Live map centre [lng, lat] — the honest fallback origin. */
  mapCenter: [number, number];
  now?: Date;
  pubLimit?: number;
  areaLimit?: number;
  placeLimit?: number;
  ukBasePubLimit?: number;
};

/**
 * Turn chooser-shaped place matches into map-search rows with honest distance
 * labels. Pure so MapSearchSuggest stays a thin render, and so limited-coverage
 * arrivals can answer with places alone when venues/localities are emptied.
 */
export function buildMapPlaceSuggestions(input: {
  query: string;
  places: readonly UkPlace[];
  /** Names already shown as local areas — dropped to avoid a double row. */
  excludedNames?: readonly string[];
  /** Curated city currently on screen — its own guide row is not re-offered. */
  currentCityId?: CityId;
  userLocation: { lat: number; lng: number } | null;
  mapCenter: [number, number];
  limit?: number;
}): PlaceSuggestion[] {
  const limit = input.limit ?? SUGGEST_PLACE_LIMIT;
  if (limit <= 0) return [];
  const origin: SuggestOrigin = input.userLocation ? "user" : "map-centre";
  const originPoint: [number, number] = input.userLocation
    ? [input.userLocation.lng, input.userLocation.lat]
    : input.mapCenter;
  const excluded = new Set(
    (input.excludedNames ?? []).map((name) => normalizeSearchText(name)).filter(Boolean),
  );
  const results: PlaceSuggestion[] = [];
  for (const result of buildCityChooserSearchResults(
    input.query,
    listEnabledCities(),
    input.places,
    Math.max(limit + excluded.size, limit),
  )) {
    if (excluded.has(normalizeSearchText(result.name))) continue;
    if (
      result.kind === "curated" &&
      input.currentCityId !== undefined &&
      result.cityId === input.currentCityId &&
      normalizeSearchText(result.name) ===
        normalizeSearchText(
          listEnabledCities().find((city) => city.id === result.cityId)
            ?.displayName ?? "",
        )
    ) {
      // Already on this city guide — the empty-query nearby areas cover it.
      continue;
    }
    const center: [number, number] = [result.lng, result.lat];
    const distanceKm = distanceKmFrom(originPoint, center);
    results.push({
      key: `place:${result.kind}:${result.href}:${result.name}`,
      name: result.name,
      contextLabel: result.kind === "uncovered" ? result.context : "",
      description: result.kind === "curated" ? result.description : "",
      href: result.href,
      placeKind: result.kind,
      ...(result.kind === "curated" ? { cityId: result.cityId } : {}),
      center,
      flyZoom: UK_PLACE_MAP_ZOOM,
      distanceKm,
      distanceLabel: formatSuggestDistance(distanceKm, origin),
    });
    if (results.length >= limit) break;
  }
  return results;
}


/**
 * Match tier of a query against a set of labels (name + aliases):
 * 0 = whole-label exact, 1 = starts a label or one of its words, 2 = appears
 * inside a label (only for queries of two or more characters, so a single stray
 * key never floods the panel). null = no match.
 */
function matchTier(labels: readonly string[], query: string): number | null {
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

/**
 * The price the map's pins already show for a venue: a contributor's verified
 * drop overrides the baseline. Mirrors lib/areaButton so the popup and the area
 * sheet never disagree on a pub's price.
 */
export function mapSearchVerifiedPrice(venue: Venue): number | null {
  const price = isPubVenue(venue)
    ? venue.latestContributorPrice ?? venue.cheapestPrice
    : venue.cheapestPrice;
  return typeof price === "number" && Number.isFinite(price) && price > 0 ? price : null;
}

function distanceKmFrom(origin: [number, number], point: [number, number]): number {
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

/**
 * Borough centroids derived from the loaded pins: the mean position of every
 * venue whose primaryBorough matches. Gives a fly target for boroughs (like
 * Hackney) that aren't one of the modelled areas but that people still search.
 */
function buildBoroughCentroids(
  venues: Venue[],
): Map<string, { center: [number, number]; count: number }> {
  const acc = new Map<string, { lng: number; lat: number; count: number }>();
  for (const venue of venues) {
    const name = (venue.primaryBorough ?? "").trim();
    if (!name) continue;
    if (!Number.isFinite(venue.latitude) || !Number.isFinite(venue.longitude)) continue;
    const current = acc.get(name) ?? { lng: 0, lat: 0, count: 0 };
    current.lng += venue.longitude;
    current.lat += venue.latitude;
    current.count += 1;
    acc.set(name, current);
  }
  const out = new Map<string, { center: [number, number]; count: number }>();
  for (const [name, sum] of acc) {
    out.set(name, { center: [sum.lng / sum.count, sum.lat / sum.count], count: sum.count });
  }
  return out;
}

/** Kind precedence when tier + distance tie: a modelled area (with its coverage
 *  chip) leads, then a named locality, then a plain borough. */
const AREA_KIND_RANK: Record<AreaSuggestion["kind"], number> = {
  area: 0,
  locality: 1,
  borough: 2,
};

/** Areas first by match tier, then nearest, then modelled area over a locality
 *  over a plain borough, then name — a stable, deterministic order. */
function compareArea(
  left: { tier: number; suggestion: AreaSuggestion },
  right: { tier: number; suggestion: AreaSuggestion },
): number {
  if (left.tier !== right.tier) return left.tier - right.tier;
  const leftKm = Number.isFinite(left.suggestion.distanceKm) ? left.suggestion.distanceKm : Infinity;
  const rightKm = Number.isFinite(right.suggestion.distanceKm) ? right.suggestion.distanceKm : Infinity;
  if (leftKm !== rightKm) return leftKm - rightKm;
  if (left.suggestion.kind !== right.suggestion.kind) {
    return AREA_KIND_RANK[left.suggestion.kind] - AREA_KIND_RANK[right.suggestion.kind];
  }
  return left.suggestion.name.localeCompare(right.suggestion.name);
}

function comparePub(
  left: { tier: number; suggestion: PubSuggestion },
  right: { tier: number; suggestion: PubSuggestion },
): number {
  if (left.tier !== right.tier) return left.tier - right.tier;
  const leftKm = Number.isFinite(left.suggestion.distanceKm) ? left.suggestion.distanceKm : Infinity;
  const rightKm = Number.isFinite(right.suggestion.distanceKm) ? right.suggestion.distanceKm : Infinity;
  if (leftKm !== rightKm) return leftKm - rightKm;
  return left.suggestion.name.localeCompare(right.suggestion.name);
}

function buildPubSuggestion(
  venue: Venue,
  originPoint: [number, number],
  origin: SuggestOrigin,
): PubSuggestion {
  const distanceKm = distanceKmFrom(originPoint, [
    venue.longitude,
    venue.latitude,
  ]);
  const price = mapSearchVerifiedPrice(venue);
  const anchor = compactVenueAnchor(venue);
  const canShowPrice = isPubVenue(venue) || anchor !== null;

  return {
    id: venue.id,
    name: venue.name,
    ...(venue.kind !== undefined ? { kind: venue.kind } : {}),
    typeLabel: venueKindLabel(venue.kind),
    boroughLabel: venueAreaLabel(venue),
    priceLabel:
      price !== null && canShowPrice ? formatGbp(price) : null,
    anchor,
    distanceKm,
    distanceLabel: formatSuggestDistance(distanceKm, origin),
  };
}

/**
 * Venues whose names match the query, best match first. On the plain pint view
 * a pub with a verified price ranks above an unpriced pub, and both rank above
 * other venues, within one match tier.
 */
function rankPubSuggestions(input: {
  venues: readonly Venue[];
  query: string;
  drinkCategory: string | undefined;
  originPoint: [number, number];
  origin: SuggestOrigin;
  limit: number;
}): PubSuggestion[] {
  const { venues, query, originPoint, origin } = input;
  const prepared = prepareMapSearchQuery(query);
  if (!prepared) return [];
  const pubMatches: { tier: number; pintRank: number; suggestion: PubSuggestion }[] = [];
  const preferPints = !input.drinkCategory || input.drinkCategory === "beer";
  const seen = new Set<string>();
  for (const venue of venues) {
    if (!venue.name || seen.has(venue.id)) continue;
    const tier = placeNameTier(venue, prepared);
    if (tier === null) continue;
    seen.add(venue.id);
    pubMatches.push({
      tier,
      pintRank: isPubVenue(venue) ? mapSearchVerifiedPrice(venue) !== null ? 0 : 1 : 2,
      suggestion: buildPubSuggestion(venue, originPoint, origin),
    });
  }
  return pubMatches
    .sort((left, right) => {
      if (left.tier !== right.tier) return left.tier - right.tier;
      if (preferPints && left.pintRank !== right.pintRank) return left.pintRank - right.pintRank;
      return comparePub(left, right);
    })
    .slice(0, Math.max(0, input.limit))
    .map((entry) => entry.suggestion);
}

function appendLocalityAndBoroughMatches(input: {
  areaMatches: { tier: number; suggestion: AreaSuggestion }[];
  localities: Locality[];
  stations: readonly MapSearchStation[];
  venues: Venue[];
  modelledLabels: ReadonlySet<string>;
  query: string;
  isEmptyQuery: boolean;
  originPoint: [number, number];
  origin: SuggestOrigin;
}): void {
  const {
    areaMatches,
    localities,
    stations,
    venues,
    modelledLabels,
    query,
    isEmptyQuery,
    originPoint,
    origin,
  } = input;
  const shownLocalityLabels = new Set<string>();

  // Localities (public/data/london_localities.json) join only for a typed query
  // - the empty-query prompt stays to the modelled areas. A locality whose name
  // is already a modelled area (or one of its aliases) is dropped so search never
  // double-lists it; the curated area, with its coverage chip, wins. Localities
  // carry NO coverage - they are places to fly to, not coverage promises.
  if (!isEmptyQuery) {
    for (const locality of localities) {
      const label = normalizeSearchText(locality.name);
      if (!label || modelledLabels.has(label) || shownLocalityLabels.has(label)) continue;
      const tier = matchTier([locality.name], query);
      if (tier === null) continue;
      if (!Number.isFinite(locality.lng) || !Number.isFinite(locality.lat)) continue;
      shownLocalityLabels.add(label);
      const center: [number, number] = [locality.lng, locality.lat];
      const distanceKm = distanceKmFrom(originPoint, center);
      areaMatches.push({
        tier,
        suggestion: {
          key: `locality:${kebabSlug(locality.name)}`,
          kind: "locality",
          slug: `locality:${kebabSlug(locality.name)}`,
          name: locality.name,
          contextLabel: locality.borough,
          areaNewsArea: slugifyBorough(locality.borough),
          center,
          flyZoom: LOCALITY_FLY_ZOOM,
          distanceKm,
          distanceLabel: formatSuggestDistance(distanceKm, origin),
          coverage: null,
        },
      });
    }
  }

  // Stations join only for a typed query, as locality-kind rows: picking one
  // flies to the station and opens the same ad-hoc ring sheet a locality
  // pick opens, so no new camera or sheet path is needed. The row is named
  // "<name> station" so it never reads as the area of the same name (Camden
  // the area and Camden station are different answers), and it carries no
  // coverage: a station is a place to fly to, not a coverage promise.
  if (!isEmptyQuery) {
    const shownStationKeys = new Set<string>();
    for (const station of stations) {
      const tier = matchTier([station.name], query);
      if (tier === null) continue;
      if (!Number.isFinite(station.lng) || !Number.isFinite(station.lat)) continue;
      const key = `station:${kebabSlug(station.name)}:${station.lat},${station.lng}`;
      if (shownStationKeys.has(key)) continue;
      shownStationKeys.add(key);
      const center: [number, number] = [station.lng, station.lat];
      const distanceKm = distanceKmFrom(originPoint, center);
      areaMatches.push({
        tier,
        suggestion: {
          key,
          kind: "locality",
          slug: `station:${kebabSlug(station.name)}`,
          name: `${station.name} station`,
          contextLabel: Number.isFinite(station.zone) ? `Station · Zone ${station.zone}` : "Station",
          areaNewsArea: "",
          center,
          flyZoom: LOCALITY_FLY_ZOOM,
          distanceKm,
          distanceLabel: formatSuggestDistance(distanceKm, origin),
          coverage: null,
        },
      });
    }
  }

  // Boroughs join only for a typed query (empty-query prompts stay to the
  // modelled areas). A borough whose name is already a modelled area (or one of
  // its aliases) is dropped so we never show "Camden" twice - the curated area,
  // with its real centre and coverage, wins.
  if (!isEmptyQuery) {
    for (const [name, info] of buildBoroughCentroids(venues)) {
      const label = normalizeSearchText(name);
      // Drop a borough that collides with a modelled area (curated area wins) or
      // with a locality already shown (no "Bromley" twice - the locality centroid
      // is the finer target).
      if (modelledLabels.has(label) || shownLocalityLabels.has(label)) continue;
      const tier = matchTier([name], query);
      if (tier === null) continue;
      const distanceKm = distanceKmFrom(originPoint, info.center);
      areaMatches.push({
        tier,
        suggestion: {
          key: `borough:${kebabSlug(name)}`,
          kind: "borough",
          slug: `borough:${kebabSlug(name)}`,
          name,
          contextLabel: "",
          areaNewsArea: slugifyBorough(name),
          center: info.center,
          distanceKm,
          distanceLabel: formatSuggestDistance(distanceKm, origin),
          coverage: null,
        },
      });
    }
  }
}

/**
 * Everything the map search popup renders, derived once and hermetically
 * testable. Matches AREAS (the modelled Night Areas, then the Greater London
 * locality gazetteer, then boroughs that don't collide with either) and PUBS by
 * name. Distance labels follow formatSuggestDistance. Only modelled areas carry
 * a coverage chip; localities and boroughs are navigation targets, not coverage promises.
 *
 * When `places` is supplied and the query is two or more characters, UK places
 * from the national gazetteer join as a third group (same routing as
 * buildCityChooserSearchResults). On a limited-coverage arrival, pass `includeLocalResults:
 * false` so emptied venues/localities do not leave an empty panel — places fill
 * the gap.
 *
 * An empty query returns the nearest few areas (a minimal, taste-first prompt)
 * and no pubs. A non-empty query with no match returns empty groups, so the
 * shell can show one honest "nothing matching" line rather than a dead panel.
 */
export function buildMapSearchSuggestions(input: MapSearchSuggestInput): MapSearchSuggestions {
  const { cityId, userLocation, mapCenter, now = new Date() } = input;
  const includeLocalResults = input.includeLocalResults !== false;
  const venues = includeLocalResults ? input.venues : [];
  const localities = includeLocalResults ? (input.localities ?? []) : [];
  const places = input.places ?? [];
  const pubLimit = input.pubLimit ?? SUGGEST_PUB_LIMIT;
  const query = normalizeSearchText(input.query);
  const isEmptyQuery = query.length === 0;

  const origin: SuggestOrigin = userLocation ? "user" : "map-centre";
  const originPoint: [number, number] = userLocation
    ? [userLocation.lng, userLocation.lat]
    : mapCenter;

  const areaMatches: { tier: number; suggestion: AreaSuggestion }[] = [];
  const modelledLabels = new Set<string>();

  if (includeLocalResults) {
    const areas = getNightAreasForCity(cityId);
    for (const area of areas) {
      modelledLabels.add(normalizeSearchText(area.name));
      for (const alias of area.aliases) modelledLabels.add(normalizeSearchText(alias));
    }

    for (const area of areas) {
      // Empty query: every area is an equal-tier "nearby" candidate, ranked by
      // distance below. Typed query: keep only the ones that match.
      const tier = isEmptyQuery ? 1 : matchTier([area.name, ...area.aliases], query);
      if (tier === null) continue;
      const center: [number, number] = [area.centre.lng, area.centre.lat];
      const distanceKm = distanceKmFrom(originPoint, center);
      areaMatches.push({
        tier,
        suggestion: {
          key: `area:${area.slug}`,
          kind: "area",
          slug: area.slug,
          name: area.name,
          contextLabel: "",
          areaNewsArea: area.slug,
          center,
          distanceKm,
          distanceLabel: formatSuggestDistance(distanceKm, origin),
          coverage: areaCoverageLabel(area, now),
        },
      });
    }

    appendLocalityAndBoroughMatches({
      areaMatches,
      localities,
      stations: cityId === "london" ? (input.stations ?? []) : [],
      venues,
      modelledLabels,
      query,
      isEmptyQuery,
      originPoint,
      origin,
    });
  }

  const areaLimit = input.areaLimit ?? (isEmptyQuery ? SUGGEST_EMPTY_AREA_LIMIT : SUGGEST_AREA_LIMIT);
  const sortedAreas = areaMatches.sort(compareArea).slice(0, Math.max(0, areaLimit));
  const rankedAreas = sortedAreas.map((entry) => entry.suggestion);

  const rankedPubs = includeLocalResults && !isEmptyQuery
    ? rankPubSuggestions({ venues, query, drinkCategory: input.drinkCategory, originPoint, origin, limit: pubLimit })
    : [];

  // National places join only for a typed query of two or more characters
  // (searchUkPlaces / chooser already enforce that). Names already shown as
  // local areas are dropped so Camden is not listed twice on a London map.
  const rankedPlaces =
    isEmptyQuery || places.length === 0
      ? []
      : buildMapPlaceSuggestions({
          query: input.query,
          places,
          excludedNames: rankedAreas.map((area) => area.name),
          currentCityId: cityId,
          userLocation,
          mapCenter,
          limit: input.placeLimit ?? SUGGEST_PLACE_LIMIT,
        });

  // Resident base pubs only (lib/ukBasePubSearch.ts). Curated venues keep the
  // Venues group; this is a separate "Pubs on the map" lane so an unpriced OSM
  // pin never masquerades as a priced product row.
  const shownVenueIds = new Set([...rankedPubs.map(({ id }) => id), ...(input.indexedVenueIds ?? [])]);
  const rankedUkBasePubs = isEmptyQuery
    ? []
    : searchUkBasePubsByName({
        pubs: (input.ukBasePubs ?? []).filter(({ curatedVenueId }) => !shownVenueIds.has(curatedVenueId)),
        query: input.query,
        userLocation,
        mapCenter,
        limit: input.ukBasePubLimit ?? SUGGEST_UK_BASE_PUB_LIMIT,
      });

  return {
    origin,
    query,
    areas: rankedAreas,
    pubs: rankedPubs,
    places: rankedPlaces,
    ukBasePubs: rankedUkBasePubs,
    hasResults:
      rankedAreas.length > 0 ||
      rankedPubs.length > 0 ||
      rankedPlaces.length > 0 ||
      rankedUkBasePubs.length > 0,
    isEmptyQuery,
    exactArea: !isEmptyQuery && sortedAreas[0]?.tier === 0,
  };
}
