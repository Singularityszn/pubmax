import { useDeferredValue, useEffect, useMemo, useState, type ReactNode } from "react";
import type { CityId } from "@/lib/cities";
import { listEnabledCities } from "@/lib/cities";
import type { Beer } from "@/lib/beers";
import { isExactMenuName, menuSearchTerm } from "@/lib/menuLabels";
import type { MenuPlace } from "@/lib/ukMenuLocations";
import { isMapPostcodeDistrict, mapSearchMissAreaNames } from "@/lib/mapSearchRecovery";
import { pubPostalCode } from "@/lib/pubPostalCode.mjs";
import { stationQuery } from "@/lib/stationSearch";
import { mapSearchNameTier, mapSearchNamesVenue, mapSearchPintRank, searchMapSearchIndex, type MapSearchIndex, type MapSearchIndexResult } from "@/lib/mapSearchIndex";
import { canSuggestPints, mapSearchPints } from "@/lib/mapSearchPints";
import {
  buildMapSearchSuggestions, mapSearchDuplicateVenueLabelKeys, mapSearchVenuesLeadAreas,
  mapSearchVerifiedPrice, mergeMapSearchVenueSuggestions, UK_BASE_SEARCH_GROUP_LABEL,
  type AreaSuggestion, type MapSearchSuggestions, type PlaceSuggestion, type PubSuggestion, type UkBasePubSuggestion,
} from "@/lib/mapSearchSuggest";
import { reviewedBaseClub } from "@/lib/ukBaseClubs";
import { exactPlaceLeads } from "@/lib/ukPlaceSearch";
import { NO_HOTEL_MATCHES, saysHotel, type Hotel } from "@/lib/hotels";
import { useHotelMatches } from "@/lib/useHotels";
import type { MapSearchSuggestProps } from "./MapSearchSuggest";
import { useMapSearchIndex } from "./useMapSearchIndex";
import { usePressedMapResults } from "./useMapSearchKeyboard";
import { useMapSearchMiss } from "./useMapSearchMiss";
import { useMapSearchStations } from "./useMapSearchStations";
import { includeExactClubs, mapResultOrder, useNationalPubFallback, type NationalSuggestion } from "./useNationalPubFallback";

// A style such as IPA must not offer a pub such as the Municipal Club on Enter.
const NO_PLACES = {
  menuFirst: false, hotelsFirst: false, hotelMatches: NO_HOTEL_MATCHES, menuPlaces: [], indexedCities: [], currentCityVenueItems: [], crossCityIndexedVenues: [], mergedUkBasePubs: [],
  suggestions: { areas: [], pubs: [], places: [], hasResults: false, exactArea: false, origin: "map-centre" as const },
  pubGroupLabel: "", indexedVenueCount: 0,
};

export type FlatItem =
  | { type: "menu"; item: MenuPlace }
  | { type: "hotel"; item: Hotel }
  | { type: "drink"; item: Beer }
  | { type: "city"; item: Extract<MapSearchIndexResult, { kind: "city" }> }
  | { type: "indexedVenue"; item: Extract<MapSearchIndexResult, { kind: "venue" }> }
  | { type: "area"; item: AreaSuggestion }
  | { type: "pub"; item: PubSuggestion }
  | { type: "place"; item: PlaceSuggestion }
  | { type: "ukBase"; item: UkBasePubSuggestion | NationalSuggestion };

// Match local names and aliases the same way whether or not menus loaded.
export function exactSearchOption(row: FlatItem, query: string, venues: MapSearchSuggestProps["venues"], exactArea?: AreaSuggestion) {
  if (row.type === "drink" || row.type === "hotel") return false;
  if (isExactMenuName(row.item, query)) return true;
  if (row.type === "area") return row.item === exactArea || !!row.item.stationGuide;
  if (row.type === "indexedVenue") {
    return mapSearchNamesVenue(row.item, query) ||
      mapSearchNameTier(row.item.searchNames ?? [], query) === 0;
  }
  if (row.type === "pub" || row.type === "ukBase") {
    const { id, name } = row.item;
    const sourceName = row.type === "pub" ? venues.find((venue) => venue.id === id)?.sourceName
      : "pub" in row.item ? row.item.pub.sourceName : undefined;
    const area = row.type === "pub" ? row.item.boroughLabel : row.item.address;
    return mapSearchNamesVenue({ id, name, sourceName, area }, query);
  }
  return false;
}

// The desktop toolbar mounts before anyone searches. Load the address list
// only for a possible menu name. Always match the latest query after loading.
function usePlaceMenus(input: string, includeLondon: boolean) {
  const [index, setIndex] = useState<typeof import("@/lib/menuPlaces") | null>(null);
  const [failedInput, setFailedInput] = useState<string | null>(null);
  // Menu lookup is name-only. The national index owns UK postcodes and Eircodes.
  const needed = Boolean(menuSearchTerm(input)) && !isMapPostcodeDistrict(input) && !pubPostalCode(input);
  const failed = needed && !index && failedInput === input;
  const loading = needed && !index && !failed;
  useEffect(() => {
    if (!loading) return;
    let active = true;
    const fail = () => { if (active) setFailedInput(input); };
    const timeout = window.setTimeout(fail, 4000);
    void import("@/lib/menuPlaces").then((menus) => { if (active) setIndex(menus); }, fail);
    return () => { active = false; window.clearTimeout(timeout); };
  }, [loading, input]);
  useEffect(() => () => setFailedInput(null), [input]);

  const matches = useMemo(() => needed && index
    ? index.menuMatches(input, includeLondon) : [], [index, input, includeLondon, needed]);
  return { matches, loading, failed };
}

// Only genuine name matches can add a menu. A drink question still owns the panel.
function useQueryMatches({
  cityId, query, deferredQuery, includeLocalResults, drinkCategory, allowPints, priceResults,
  panelEnabled, localLoading, canSelectBase, newSuggestions, indexedCount,
}: {
  cityId: CityId; query: string; deferredQuery: string; includeLocalResults: boolean;
  drinkCategory?: string; allowPints?: boolean; priceResults: ReactNode;
  panelEnabled: boolean; localLoading: boolean; canSelectBase: boolean; newSuggestions: MapSearchSuggestions; indexedCount: number;
}) {
  const trimmed = query.trim();
  const deferredTrimmed = deferredQuery.trim();
  const querySettled = deferredTrimmed === trimmed;
  const pints = canSuggestPints({ cityId, includeLocalResults, drinkCategory, allowPints });
  const { drinks, heading } = useMemo(() => mapSearchPints(querySettled && !priceResults ? trimmed : null, { cityId, includeLocalResults, drinkCategory, allowPints }), [cityId, includeLocalResults, drinkCategory, allowPints, querySettled, priceResults, trimmed]);
  const nearby = cityId === "london" && includeLocalResults && stationQuery(trimmed).nearby;
  const menuQuery = (includeLocalResults || canSelectBase) && querySettled &&
    !nearby && !heading && !drinks.length && !priceResults ? trimmed : "";
  const { matches: newMenuPlaces, loading: menusLoading, failed: menusFailed } =
    usePlaceMenus(menuQuery, cityId === "london" && includeLocalResults);
  const localMiss = panelEnabled && querySettled && !localLoading && canSelectBase &&
    !nearby && !heading && priceResults === null && !newSuggestions.hasResults && indexedCount === 0;
  const national = useNationalPubFallback(localMiss ? trimmed : "");
  // Enter waits for this reply, because a pub can share the full name of a menu.
  const menuFirst = newMenuPlaces.some((place) => isExactMenuName(place, trimmed));
  const searchIndexLoading = localLoading || menusLoading || national.loading;
  const clubQuery = canSelectBase && newSuggestions.places.length ? deferredTrimmed : "";
  const newMergedUkBasePubs = useMemo(
    () => national.rows.length ? national.rows : includeExactClubs(newSuggestions.ukBasePubs, clubQuery),
    [national.rows, newSuggestions.ukBasePubs, clubQuery],
  );

  return {
    trimmed, deferredTrimmed, querySettled, pints, drinks, heading, nearby,
    newMenuPlaces, national, menuFirst, searchIndexLoading, newMergedUkBasePubs, menusFailed,
    hotelQuery: panelEnabled && !localLoading && !localMiss && !isMapPostcodeDistrict(menuQuery) && !pubPostalCode(menuQuery) ? menuQuery : "",
  };
}

function useIndexedResults({
  searchIndex, venues, query, deferredQuery, drinkCategory, openingMatches,
}: Pick<MapSearchSuggestProps, "venues" | "query" | "drinkCategory" | "openingMatches"> & {
  searchIndex: MapSearchIndex | null;
  deferredQuery: string;
}) {
  // Only an indexed beer search consults these ranks. Do not scan the whole
  // city when new pins arrive under a closed or empty search field.
  const preferPints = !drinkCategory || drinkCategory === "beer";
  const rankVenues = searchIndex && deferredQuery.trim() && preferPints
    ? venues : undefined;
  const knownPintRanks = useMemo(() => rankVenues && new Map(rankVenues.map((venue) => [
    venue.id, mapSearchPintRank(venue.kind, mapSearchVerifiedPrice(venue)),
  ])), [rankVenues]);

  const opening = !searchIndex && deferredQuery === query ? openingMatches : undefined;
  return useMemo(
    () => {
      const cityOnlyIndex = {
        cities: listEnabledCities().map((city) => ({
          id: city.id,
          name: city.displayName,
        })),
        venues: [],
      } satisfies MapSearchIndex;
      const cityResults = searchMapSearchIndex(cityOnlyIndex, deferredQuery);
      const venueResults = searchIndex
        ? searchMapSearchIndex(searchIndex, deferredQuery, undefined, {
            preferPints,
            pintRankByVenueId: knownPintRanks,
          }).filter(
            (result) => result.kind === "venue",
          )
        : opening ?? [];
      return [...cityResults, ...venueResults];
    },
    [deferredQuery, preferPints, knownPintRanks, searchIndex, opening],
  );
}

// Freeze one ordering for pointer, keyboard and listbox while a choice is pressed.
export function useMapSearchOptions({
  openingMatches, mode = "overlay", cityId, query: mapQuery, inputQuery: query = mapQuery,
  venues, drinkCategory, localities, places = [], includeLocalResults = true, allowPints,
  ukBasePubs = [], userLocation, mapCenter, onSelectUkBasePub, priceResults = null,
}: MapSearchSuggestProps, panelEnabled: boolean) {
  const deferredQuery = useDeferredValue(mapQuery);
  const { searchIndex, venueIndexLoading, indexUnread, ensureSearchIndex } =
    useMapSearchIndex(cityId, venues, mode === "overlay", panelEnabled);
  const { stations, loading: stationsLoading } = useMapSearchStations({ cityId, includeLocalResults, panelEnabled, query });
  const localLoading = venueIndexLoading || stationsLoading;

  const missAreaNames = useMemo(
    () => mapSearchMissAreaNames(cityId, includeLocalResults),
    [cityId, includeLocalResults],
  );

  const indexedResults = useIndexedResults({
    searchIndex, venues, query, deferredQuery, drinkCategory, openingMatches,
  });
  const newIndexedCities = useMemo(
    () => indexedResults.filter((result): result is Extract<MapSearchIndexResult, { kind: "city" }> => result.kind === "city"),
    [indexedResults],
  );
  const newSuggestions = useMemo(
    () => buildMapSearchSuggestions({
      cityId,
      query: deferredQuery,
      venues,
      drinkCategory,
      localities,
      stations,
      places,
      includeLocalResults,
      ukBasePubs,
      awaitingVenueIndex: venueIndexLoading,
      indexedVenueIds: indexedResults.flatMap((result) => result.kind === "venue" ? [result.id] : []),
      userLocation,
      mapCenter,
    }),
    [cityId, deferredQuery, venues, drinkCategory, localities, stations, places, includeLocalResults,
      ukBasePubs, venueIndexLoading, indexedResults, userLocation, mapCenter],
  );
  // Rank local index hits alongside held pubs, even outside the viewport.
  const { currentCityIndexedVenues, indexedVenues } = useMemo(() => {
    const localVenueIds = new Set(newSuggestions.pubs.map((pub) => pub.id));
    const venueResults = indexedResults.filter(
      (result): result is Extract<MapSearchIndexResult, { kind: "venue" }> =>
        result.kind === "venue" &&
        (result.cityId !== cityId || !localVenueIds.has(result.id)),
    );
    const currentCity = venueResults.filter((result) => result.cityId === cityId);
    return {
      currentCityIndexedVenues: currentCity,
      indexedVenues: [
        ...currentCity,
        ...venueResults.filter((result) => result.cityId !== cityId),
      ],
    };
  }, [cityId, indexedResults, newSuggestions.pubs]);
  const newCrossCityIndexedVenues = useMemo(() => indexedVenues.slice(currentCityIndexedVenues.length), [currentCityIndexedVenues.length, indexedVenues]);
  const newCurrentCityVenueItems = useMemo(() => mergeMapSearchVenueSuggestions({
    query: deferredQuery,
    drinkCategory,
    venues,
    pubs: newSuggestions.pubs,
    indexedVenues: currentCityIndexedVenues,
  }), [currentCityIndexedVenues, deferredQuery, drinkCategory, newSuggestions.pubs, venues]);

  const {
    trimmed, deferredTrimmed, querySettled, pints, drinks, heading, nearby,
    newMenuPlaces, national, menuFirst, searchIndexLoading: pubsLoading, newMergedUkBasePubs, menusFailed, hotelQuery,
  } = useQueryMatches({
    cityId, query, deferredQuery, includeLocalResults, drinkCategory, allowPints, priceResults,
    panelEnabled, localLoading, canSelectBase: Boolean(onSelectUkBasePub), newSuggestions, indexedCount: indexedResults.length,
  });

  // A full café name should beat a fuzzy pub result such as The Bell for
  // The Dell. Keep an exact local pub, area or station ahead of a menu or a hotel.
  const exact = (row: FlatItem) => exactSearchOption(row, trimmed, venues);
  const localMatch = Boolean(menuFirst || hotelQuery || national.hotels.asked || national.hotels.named) && (newSuggestions.exactArea ||
    [...national.rows, ...newSuggestions.ukBasePubs].some((item) => exact({ type: "ukBase", item })) ||
    newCurrentCityVenueItems.some(exact) ||
    newCrossCityIndexedVenues.some((item) => exact({ type: "indexedVenue", item })));
  // A town keeps its place above The Dorchester, but the hotel still shows.
  const placeMatch = !saysHotel(trimmed) && newSuggestions.places.some((item) => exact({ type: "place", item }));
  // A search the phone can answer in full never leaves it. A miss already asked the server for pubs and hotels together.
  const { matches: besidePubs, loading: hotelsLoading } = useHotelMatches(localMatch ? "" : hotelQuery);
  // Enter waits for hotels only when the words ask for one, so a pub still opens at once.
  const searchIndexLoading = pubsLoading || (hotelsLoading && saysHotel(trimmed));
  const newHotelMatches = national.hotels.hotels.length ? national.hotels : besidePubs;
  const { rows, onPointerDown } = usePressedMapResults(query, heading ? NO_PLACES : {
    menuFirst: menuFirst && !localMatch && !placeMatch,
    hotelsFirst: (newHotelMatches.asked || newHotelMatches.named) && !localMatch && !placeMatch, hotelMatches: newHotelMatches,
    menuPlaces: newMenuPlaces, indexedCities: newIndexedCities, suggestions: newSuggestions, currentCityVenueItems: newCurrentCityVenueItems,
    crossCityIndexedVenues: newCrossCityIndexedVenues, mergedUkBasePubs: newMergedUkBasePubs,
    pubGroupLabel: newMergedUkBasePubs.some((row) => reviewedBaseClub(row.id))
      ? "Places on the map" : national.rows.length ? "Pub results" : UK_BASE_SEARCH_GROUP_LABEL,
    indexedVenueCount: indexedVenues.length,
  });
  const { hotelMatches, menuPlaces, indexedCities, suggestions, currentCityVenueItems, crossCityIndexedVenues, mergedUkBasePubs, pubGroupLabel } = rows;

  const duplicateVenueLabels = useMemo(() => mapSearchDuplicateVenueLabelKeys([
      ...currentCityVenueItems,
      ...crossCityIndexedVenues.map((item) => ({ type: "indexedVenue" as const, item })),
    ], cityId, searchIndex?.cities ?? []), [cityId, crossCityIndexedVenues, currentCityVenueItems, searchIndex]);

  const topVenueName = currentCityVenueItems[0]?.item.name ?? crossCityIndexedVenues[0]?.name;
  const placesLead = !suggestions.exactArea && exactPlaceLeads(deferredQuery, suggestions.places, topVenueName);
  const pubOrder = mapResultOrder(placesLead, deferredQuery, mergedUkBasePubs[0]);
  const groupOrder = useMemo(() => {
    const order = rows.menuFirst ? ["menus", ...pubOrder] as const : [...pubOrder, "menus"] as const;
    return rows.hotelsFirst ? ["hotels", ...order] as const : [...order, "hotels"] as const;
  }, [rows.hotelsFirst, rows.menuFirst, pubOrder]);
  const venuesLead = mapSearchVenuesLeadAreas({
    query: deferredQuery,
    pubCount: suggestions.pubs.length,
    indexedVenueCount: rows.indexedVenueCount,
    exactArea: suggestions.exactArea,
    topVenueName,
  });

  const items = useMemo<FlatItem[]>(() => {
    const beers = drinks.map((item) => ({ type: "drink" as const, item }));
    const cities = indexedCities.map((item) => ({ type: "city" as const, item }));
    const areas = suggestions.areas.map((item) => ({ type: "area" as const, item }));
    const indexed = crossCityIndexedVenues.map((item) => ({
      type: "indexedVenue" as const,
      item,
    }));
    const places = suggestions.places.map((item) => ({ type: "place" as const, item }));
    const ukBase = mergedUkBasePubs.map((item) => ({ type: "ukBase" as const, item }));
    const pubs = [...currentCityVenueItems, ...indexed];
    const local = venuesLead ? [...pubs, ...areas] : [...areas, ...pubs];
    const menus = menuPlaces.map((item) => ({ type: "menu" as const, item }));
    const groups = { local, places, base: ukBase, menus, hotels: hotelMatches.hotels.map((item) => ({ type: "hotel" as const, item })) };
    return [...beers, ...cities, ...groupOrder.flatMap<FlatItem>((key) => groups[key])];
  }, [groupOrder, hotelMatches, menuPlaces, drinks, crossCityIndexedVenues, currentCityVenueItems, indexedCities, mergedUkBasePubs, suggestions, venuesLead]);

  const stationGuide = querySettled ? suggestions.areas.find(area => area.stationGuide)?.stationGuide : undefined;
  // Keep the panel open for a typed miss.
  const showPanel = panelEnabled && (trimmed.length > 0 || items.length > 0);
  const hasPlaceResults =
    nearby ||
    priceResults !== null ||
    Boolean(heading ?? drinks.length) ||
    suggestions.hasResults ||
    hotelMatches.hotels.length > 0 ||
    [indexedCities, currentCityVenueItems, crossCityIndexedVenues, mergedUkBasePubs].some((rows) => rows.length > 0);
  const hasResults = hasPlaceResults || menuPlaces.length > 0;
  const searchBusy = !querySettled || searchIndexLoading;
  const readFailed = indexUnread || national.failed;
  const { showEmptyLine, liveAnnouncement, message } = useMapSearchMiss({
    pints,
    // A partial menu search is not a verified miss. Keep pub retries available.
    showPanel: showPanel && (readFailed || !menusFailed),
    trimmed,
    deferredTrimmed,
    querySettled,
    searchIndexLoading,
    // A menu match does not answer for pubs that could not be checked.
    hasResults: hasPlaceResults || (menuPlaces.length > 0 && !readFailed),
    readFailed,
  });

  return {
    items, querySettled, searchIndexLoading, trimmed, nearby, groupOrder, venuesLead, stationGuide,
    searchIndex, ensureSearchIndex, stationsLoading, missAreaNames, pints, drinks, heading, hotelMatches, menuPlaces,
    indexedCities, suggestions, currentCityVenueItems, crossCityIndexedVenues, mergedUkBasePubs,
    pubGroupLabel, duplicateVenueLabels, showPanel, hasResults, searchBusy, readFailed, showEmptyLine,
    liveAnnouncement, message, onPointerDown, retryNational: national.retry, menusFailed,
  };
}
