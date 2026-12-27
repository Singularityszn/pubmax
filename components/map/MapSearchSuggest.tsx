"use client";

import { MapPricesReadContext } from "@/components/map/mapPricesReadContext";
import LondonMapGuides from "@/components/map/LondonMapGuides";
import MapSearchMissRecovery, { MapSearchPalHandoff, MapSearchPostcodeRecovery } from "@/components/map/MapSearchMissRecovery";

import { MapPin, X } from "lucide-react";
import { useCallback, useContext, useDeferredValue, useEffect, useId, useImperativeHandle, useMemo, useRef, useState, type ReactNode } from "react";

import { useMapSearchKeyboard, usePressedMapResults, type usePendingMapEnter } from "@/components/map/useMapSearchKeyboard";
import { IconButton } from "@/components/ui/icon-button";
import ReadUnavailable from "@/components/ui/read-unavailable";
import { SearchField } from "@/components/ui/search-field";
import DiscoveryIntentChoices from "@/components/discovery/DiscoveryIntentChoices";
import { trackEvent } from "@/lib/analytics";
import { stationQuery } from "@/lib/stationSearch";
import { listEnabledCities, type CityId } from "@/lib/cities";
import { mapSearchMissAreaNames } from "@/lib/mapSearchRecovery";
import {
  isCompleteMapSearchIndex,
  loadMapSearchIndex,
} from "@/lib/mapSearchIndexLoader";
import {
  mapSearchPintRank,
  searchMapSearchIndex,
  type MapSearchIndex,
  type MapSearchIndexResult,
} from "@/lib/mapSearchIndex";
import {
  buildMapSearchSuggestions,
  mapSearchDuplicateVenueLabelKeys,
  mapSearchDuplicateVenueQualifier,
  mapSearchVenuesLeadAreas,
  mapSearchVerifiedPrice,
  mergeMapSearchVenueSuggestions,
  type AreaSuggestion,
  type MapSearchAreaOption,
  type PlaceSuggestion,
  type PubSuggestion,
  type UkBasePubSuggestion,
  UK_BASE_SEARCH_GROUP_LABEL,
  UK_PLACE_SEARCH_GROUP_LABEL,
} from "@/lib/mapSearchSuggest";
import { reviewedBaseClub } from "@/lib/ukBaseClubs";
import { useNationalPubFallback, type NationalSuggestion } from "./useNationalPubFallback";
import { useMapSearchStations } from "./useMapSearchStations";
import type { LeaveMap } from "@/components/map/pubmap/useReplaceRouteQuestion";
import type { Locality } from "@/lib/localities";
import type { UkBasePub } from "@/lib/ukBasePubs";
import { exactPlaceLeads, type UkPlace } from "@/lib/ukPlaceSearch";
import type { Venue } from "@/lib/venues";
import { venueKindLabel } from "@/lib/venueKindFilters";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { MapSearchVenueMeta } from "@/components/map/MapSearchPriceResults";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import type { Beer } from "@/lib/beers";
import { canSuggestPints, defaultSearchIndex, mapSearchPints, pintChoiceQuery, PINT_SEARCH_LABEL } from "@/lib/mapSearchPints";
import { UNREAD_SEARCH_SUBJECT, useMapSearchMiss } from "@/components/map/useMapSearchMiss";
import MapSearchStatus from "@/components/map/MapSearchStatus";
import MapSearchDrinkSuggestions, { mapSearchFieldPlaceholder } from "@/components/map/MapSearchDrinkSuggestions";

import "./mapSearchSuggest.css";

// A style such as IPA must not offer a pub such as the Municipal Club on Enter.
const NO_PLACES = {
  indexedCities: [], currentCityVenueItems: [], crossCityIndexedVenues: [], mergedUkBasePubs: [],
  suggestions: { areas: [], pubs: [], places: [], hasResults: false, exactArea: false, origin: "map-centre" as const },
  pubGroupLabel: "", indexedVenueCount: 0,
};

type FlatItem =
  | { type: "drink"; item: Beer }
  | { type: "city"; item: Extract<MapSearchIndexResult, { kind: "city" }> }
  | { type: "indexedVenue"; item: Extract<MapSearchIndexResult, { kind: "venue" }> }
  | { type: "area"; item: AreaSuggestion }
  | { type: "pub"; item: PubSuggestion }
  | { type: "place"; item: PlaceSuggestion }
  | { type: "ukBase"; item: UkBasePubSuggestion | NationalSuggestion };

function itemKey({ type, item }: FlatItem) {
  if (type === "area") return `area:${item.slug}`;
  if (type === "place") return `place:${item.key}`;
  return `${type === "indexedVenue" ? "pub" : type}:${item.id}`;
}

export type SearchFieldBinding = {
  input: Omit<React.ComponentProps<typeof SearchField>, "id" | "value" | "placeholder">;
  liveAnnouncement: string;
};
export type MapSearchSuggestProps = {
  bindField?: React.Ref<SearchFieldBinding>;
  pendingEnter?: ReturnType<typeof usePendingMapEnter>;
  openingMatches?: Extract<MapSearchIndexResult, { kind: "venue" }>[];
  id: string;
  mode?: "overlay" | "toolbar";
  cityId: CityId;
  query: string;
  inputQuery?: string;
  onQueryChange: (query: string) => void;
  venues: Venue[];
  drinkCategory?: string;
  allowPints?: boolean;
  drinkPrices?: ReadonlyMap<string, MapLensPrice> | null;
  /** Greater London locality gazetteer; [] for other cities / before it loads. */
  localities: Locality[];
  /**
   * National place index (places.json). [] until the shell finishes loading it —
   * the UK places group then simply does not show.
   */
  places?: readonly UkPlace[];
  /**
   * When false, skip modelled areas / localities / boroughs / curated pubs so a
   * national or uncovered arrival answers with places + resident base pubs.
   */
  includeLocalResults?: boolean;
  /**
   * UK base pubs currently resident from the streamer. [] below the zoom gate
   * or before the first shard lands — the base group then simply does not show.
   */
  ukBasePubs?: readonly UkBasePub[];
  userLocation: { lat: number; lng: number } | null;
  mapCenter: [number, number];
  placeholder: string;
  /** Fly + open a pub's venue card (the same select a pin tap drives). */
  onSelectVenue: (id: string, cityId?: CityId) => void;
  /**
   * Open an unverified UK base pub sheet. Same seam MapVenueList uses; the
   * whole record rides because base pubs exist in no venue index.
   */
  onSelectUkBasePub?: (pub: UkBasePub) => void;
  /**
   * Navigate to a UK place or curated city guide (same hrefs as buildCityChooserSearchResults).
   * The full suggestion rides so the shell can fly in-place when already on
   * that city guide.
   */
  onSelectPlace?: (place: PlaceSuggestion) => void;
  /** Switch to a city selected from the local search index. */
  onSelectCity?: (cityId: CityId) => void;
  leaveMap?: LeaveMap;
  /** Fly the map to an area/borough centre (reduced-motion safe in the canvas). */
  onFlyToArea: (option: MapSearchAreaOption) => void;
  /** Enter with nothing highlighted and no suggestions: keep the old behaviour. */
  onSubmitQuery?: () => void;
  /** Escape on the field: close the search overlay. */
  onClose?: () => void;
  /** The answer to a drink or price question, shown above the name results. */
  priceResults?: ReactNode;
};

export default function MapSearchSuggest({
  id, bindField, pendingEnter, openingMatches,
  mode = "overlay",
  cityId,
  query: mapQuery, inputQuery: query = mapQuery,
  onQueryChange,
  venues,
  drinkCategory,
  drinkPrices,
  localities,
  places = [],
  includeLocalResults = true,
  allowPints,
  ukBasePubs = [],
  userLocation, mapCenter, placeholder,
  onSelectVenue,
  onSelectUkBasePub,
  onSelectPlace,
  onSelectCity, leaveMap, onFlyToArea,
  onClose,
  priceResults = null,
}: MapSearchSuggestProps) {
  const summary = useContext(MapPricesReadContext);

  const listboxId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const emptyStateId = useId();
  const optionId = useCallback((index: number) => `${listboxId}-opt-${index}`, [listboxId]);
  const [toolbarFocused, setToolbarFocused] = useState(false);
  const closeToolbarPanel = useCallback(() => {
    if (mode !== "toolbar") return;
    setToolbarFocused(false);
    const active = document.activeElement;
    if (active instanceof HTMLElement) active.blur();
  }, [mode]);

  const deferredQuery = useDeferredValue(mapQuery);
  const [searchIndex, setSearchIndex] = useState<MapSearchIndex | null>(null);
  const [venueIndexLoading, setSearchIndexLoading] = useState(mode === "overlay");
  const [indexUnread, setIndexUnread] = useState(false);
  const panelEnabled = mode === "overlay" || toolbarFocused;
  const { stations, loading: stationsLoading } = useMapSearchStations({ cityId, includeLocalResults, panelEnabled, query });
  const localLoading = venueIndexLoading || stationsLoading;
  const searchIndexPromiseRef = useRef<Promise<MapSearchIndex | null> | null>(null);
  // An index missing a city pack is shown, and asked for again on the next
  // focus or keystroke rather than kept until the page reloads.
  const searchIndexCompleteRef = useRef(false);
  const ensureSearchIndex = useCallback(() => {
    if (searchIndexCompleteRef.current || searchIndexPromiseRef.current) return;
    setSearchIndexLoading(true);
    const pending = loadMapSearchIndex({
      currentCityId: cityId,
      currentVenues: venues,
    })
      .then((index) => {
        searchIndexCompleteRef.current = isCompleteMapSearchIndex(index);
        setIndexUnread(!searchIndexCompleteRef.current);
        setSearchIndex(index);
        return index;
      })
      .catch(() => {
        setIndexUnread(true);
        return null;
      })
      .finally(() => {
        searchIndexPromiseRef.current = null;
        setSearchIndexLoading(false);
      });
    searchIndexPromiseRef.current = pending;
  }, [cityId, venues]);

  useEffect(() => {
    if (mode === "overlay" && !searchIndex) ensureSearchIndex();
  }, [cityId, ensureSearchIndex, mode, searchIndex]);

  const missAreaNames = useMemo(
    () => mapSearchMissAreaNames(cityId, includeLocalResults),
    [cityId, includeLocalResults],
  );

  const knownPintRanks = useMemo(() => new Map(venues.map((venue) => [
    venue.id, mapSearchPintRank(venue.kind, mapSearchVerifiedPrice(venue)),
  ])), [venues]);

  const opening = !searchIndex && deferredQuery === query ? openingMatches : undefined;
  const indexedResults = useMemo(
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
            preferPints: !drinkCategory || drinkCategory === "beer",
            pintRankByVenueId: knownPintRanks,
          }).filter(
            (result) => result.kind === "venue",
          )
        : opening ?? [];
      return [...cityResults, ...venueResults];
    },
    [deferredQuery, drinkCategory, knownPintRanks, searchIndex, opening],
  );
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

  const trimmed = query.trim();
  const deferredTrimmed = deferredQuery.trim();
  const querySettled = deferredTrimmed === trimmed;
  const pints = canSuggestPints({ cityId, includeLocalResults, drinkCategory, allowPints });
  const { drinks, heading } = useMemo(() => mapSearchPints(querySettled && !priceResults ? trimmed : null, { cityId, includeLocalResults, drinkCategory, allowPints }), [cityId, includeLocalResults, drinkCategory, allowPints, querySettled, priceResults, trimmed]);
  const nearbyLink = useRef<HTMLAnchorElement>(null);
  const nearby = cityId === "london" && includeLocalResults && stationQuery(trimmed).nearby;
  const localMiss = panelEnabled && querySettled && !localLoading && onSelectUkBasePub &&
    !nearby && !heading && priceResults === null && !newSuggestions.hasResults && indexedResults.length === 0;
  const national = useNationalPubFallback(localMiss ? trimmed : "");
  const searchIndexLoading = localLoading || national.loading;
  const newMergedUkBasePubs = useMemo(
    () => national.rows.length ? national.rows : newSuggestions.ukBasePubs.slice(0, 12),
    [national.rows, newSuggestions.ukBasePubs],
  );

  const { rows, onPointerDown } = usePressedMapResults(query, heading ? NO_PLACES : {
    indexedCities: newIndexedCities, suggestions: newSuggestions, currentCityVenueItems: newCurrentCityVenueItems,
    crossCityIndexedVenues: newCrossCityIndexedVenues, mergedUkBasePubs: newMergedUkBasePubs,
    pubGroupLabel: newMergedUkBasePubs.some((row) => reviewedBaseClub(row.id))
      ? "Places on the map" : national.rows.length ? "Pub results" : UK_BASE_SEARCH_GROUP_LABEL,
    indexedVenueCount: indexedVenues.length,
  });
  const { indexedCities, suggestions, currentCityVenueItems, crossCityIndexedVenues, mergedUkBasePubs, pubGroupLabel } = rows;

  const duplicateVenueLabels = useMemo(() => mapSearchDuplicateVenueLabelKeys([
      ...currentCityVenueItems,
      ...crossCityIndexedVenues.map((item) => ({ type: "indexedVenue" as const, item })),
    ], cityId, searchIndex?.cities ?? []), [cityId, crossCityIndexedVenues, currentCityVenueItems, searchIndex]);

  const topVenueName = currentCityVenueItems[0]?.item.name ?? crossCityIndexedVenues[0]?.name;
  const placesLead = !suggestions.exactArea && exactPlaceLeads(deferredQuery, suggestions.places, topVenueName);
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
    return [...beers, ...cities, ...(placesLead ? [...places, ...local] : [...local, ...places]), ...ukBase];
  }, [drinks, crossCityIndexedVenues, currentCityVenueItems, indexedCities, mergedUkBasePubs, suggestions, venuesLead, placesLead]);

  const stationGuide = querySettled ? suggestions.areas.find(area => area.stationGuide)?.stationGuide : undefined;
  // Keep the panel open for a typed miss.
  const showPanel = panelEnabled && (trimmed.length > 0 || items.length > 0);
  const hasResults =
    nearby ||
    priceResults !== null ||
    Boolean(heading ?? drinks.length) ||
    suggestions.hasResults ||
    [indexedCities, currentCityVenueItems, crossCityIndexedVenues, mergedUkBasePubs].some((rows) => rows.length > 0);
  const searchBusy = !querySettled || searchIndexLoading;
  const readFailed = indexUnread || national.failed;
  const { showEmptyLine, liveAnnouncement, message } = useMapSearchMiss({
    pints,
    showPanel,
    trimmed,
    deferredTrimmed,
    querySettled,
    searchIndexLoading,
    hasResults,
    readFailed,
  });

  const activate = useCallback(
    (entry: FlatItem | undefined) => {
      if (!querySettled) return;
      if (!entry) {
        nearbyLink.current?.click();
        return;
      }
      if (entry.type === "drink") {
        onQueryChange(pintChoiceQuery(trimmed, entry.item.label));
        return;
      }
      trackEvent("map_search_jump");
      if (entry.type === "city") {
        onSelectCity?.(entry.item.id);
        closeToolbarPanel();
        return;
      }
      if (entry.type === "indexedVenue") {
        onSelectVenue(entry.item.id, entry.item.cityId);
        closeToolbarPanel();
        return;
      }
      if (entry.type === "pub") {
        onSelectVenue(entry.item.id);
        closeToolbarPanel();
      } else if (entry.type === "ukBase") {
        // Prefer the dedicated seam (sets selectedBasePub + selectVenue) so the
        // unverified sheet opens; fall back to id-only select when unwired.
        if ("href" in entry.item) {
          const { href } = new URL(entry.item.href, window.location.origin);
          if (leaveMap) leaveMap("UK and Ireland", () => window.location.assign(href)); else window.location.assign(href);
        } else if (onSelectUkBasePub) onSelectUkBasePub(entry.item.pub);
        else onSelectVenue(entry.item.id);
        closeToolbarPanel();
      } else if (entry.type === "place") {
        onSelectPlace?.(entry.item);
        closeToolbarPanel();
      } else {
        const { item } = entry;
        onFlyToArea({
          slug: item.slug,
          name: item.name,
          center: item.center,
          coverage: item.coverage,
          zoom: item.flyZoom,
          kind: item.kind,
          areaNewsArea: item.areaNewsArea,
        });
        closeToolbarPanel();
      }
    },
    [closeToolbarPanel, leaveMap, onFlyToArea, onQueryChange, onSelectCity, onSelectPlace, onSelectUkBasePub, onSelectVenue, querySettled, trimmed],
  );

  const { chooseActiveIndex, safeActive, handleKeyDown, cancelPendingEnter } = useMapSearchKeyboard({
    query, querySettled, searchIndexLoading, items, itemKey, activate, mode, setToolbarFocused, onClose, pendingEnter,
    defaultItem: trimmed ? items[defaultSearchIndex(items.length, drinks.length)] : undefined,
  });

  // Typing invalidates the highlight — reset it in the change handler (an event,
  // never an effect) so the list and its active row can't drift out of sync.
  const changeQuery = useCallback(
    (next: string) => {
      ensureSearchIndex();
      chooseActiveIndex(-1);
      if (mode === "toolbar") setToolbarFocused(next.length > 0);
      onQueryChange(next);
    },
    [chooseActiveIndex, ensureSearchIndex, mode, onQueryChange],
  );

  const dismissToolbarResults = useCallback(() => {
    chooseActiveIndex(-1);
    setToolbarFocused(false);
    document.getElementById(id)?.focus();
  }, [chooseActiveIndex, id]);
  // The button leaves with the message, so focus goes back to the field first.
  const retryNational = national.retry;
  const retrySearch = useCallback(() => {
    document.getElementById(id)?.focus();
    ensureSearchIndex();
    retryNational();
  }, [ensureSearchIndex, id, retryNational]);
  useDismissOnEscape(mode === "toolbar" && showPanel, dismissToolbarResults, rootRef);

  const areaStartIndex = items.findIndex((entry) => entry.type === "area");
  const pubStartIndex = items.findIndex((entry) => entry.type === "pub" || entry.type === "indexedVenue");
  const indexedVenueStartIndex = pubStartIndex + currentCityVenueItems.length;
  const placeStartIndex = items.findIndex((entry) => entry.type === "place");
  const ukBaseStartIndex = items.findIndex((entry) => entry.type === "ukBase");
  const originNote = {
    user: "Distances from you",
    "map-centre": "",
  }[suggestions.origin];

  const renderIndexedVenue = (
    venue: Extract<MapSearchIndexResult, { kind: "venue" }>,
    index: number,
  ) => {
    const cityName = searchIndex?.cities.find((city) => city.id === venue.cityId)?.name;
    const locationLabel = venue.cityId === cityId
      ? venue.area
      : venue.area && venue.area !== cityName
        ? `${venue.area} · ${cityName ?? ""}`.trim()
        : venue.area || cityName;
    const qualifier = mapSearchDuplicateVenueQualifier({ type: "indexedVenue", item: venue }, duplicateVenueLabels, cityId, searchIndex?.cities ?? [], venues, searchIndex?.venues);
    return (
      <div
        key={`${venue.cityId}:${venue.id}`}
        id={optionId(index)}
        role="option"
        data-venue-id={venue.id}
        aria-selected={safeActive === index}
        className={`mapSearchSuggestRow${safeActive === index ? " isActive" : ""}`}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => activate({ type: "indexedVenue", item: venue })}
        onPointerEnter={() => chooseActiveIndex(index)}
      >
        <span className="mapSearchSuggestRowMain">
          <span className="mapSearchSuggestRowName">{venue.name}</span>
          <span className="mapSearchSuggestBorough">{venueKindLabel(venue.venueKind)}</span>
          {locationLabel ? <span className="mapSearchSuggestBorough">{locationLabel}</span> : null}
          {qualifier ? <span className="mapSearchSuggestBorough">{qualifier}</span> : null}
        </span>
        {venue.cityId === cityId ? (
          <MapSearchVenueMeta price={drinkPrices?.get(venue.id)} drinkCategory={drinkCategory} />
        ) : null}
      </div>
    );
  };
  const pubGroup = currentCityVenueItems.length > 0 ? (
    <div role="group" aria-label="Venues" className="mapSearchSuggestGroup">
      <p className="mapSearchSuggestGroupHead">
        <span>Venues</span>
      </p>
      {currentCityVenueItems.map((entry, offset) => {
        const index = pubStartIndex + offset;
        if (entry.type === "indexedVenue") return renderIndexedVenue(entry.item, index);
        const pub = entry.item;
        const qualifier = mapSearchDuplicateVenueQualifier(entry, duplicateVenueLabels, cityId, searchIndex?.cities ?? [], venues, searchIndex?.venues);
        return (
          <div
            key={pub.id}
            id={optionId(index)}
            role="option"
            data-venue-id={pub.id}
            aria-selected={safeActive === index}
            className={`mapSearchSuggestRow${safeActive === index ? " isActive" : ""}`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => activate({ type: "pub", item: pub })}
            onPointerEnter={() => chooseActiveIndex(index)}
          >
            <span className="mapSearchSuggestRowMain">
              <span className="mapSearchSuggestRowName">{pub.name}</span>
              <span className="mapSearchSuggestBorough">{pub.typeLabel}</span>
              {pub.boroughLabel ? (
                <span className="mapSearchSuggestBorough">{pub.boroughLabel}</span>
              ) : null}
              {qualifier ? <span className="mapSearchSuggestBorough">{qualifier}</span> : null}
            </span>
            <MapSearchVenueMeta price={drinkPrices?.get(pub.id)} drinkCategory={drinkCategory} pub={pub} distance={pub.distanceLabel} />
          </div>
        );
      })}
    </div>
  ) : null;
  const indexedVenueGroup = crossCityIndexedVenues.length > 0 ? (
    <div role="group" aria-label="Venues across city maps" className="mapSearchSuggestGroup">
      <p className="mapSearchSuggestGroupHead">
        <span>Venues across city maps</span>
      </p>
      {crossCityIndexedVenues.map((venue, offset) =>
        renderIndexedVenue(
          venue,
          indexedVenueStartIndex + offset,
        ),
      )}
    </div>
  ) : null;
  const areaGroup = suggestions.areas.length > 0 ? (
    <div role="group" aria-label="Areas" className="mapSearchSuggestGroup">
      <p className="mapSearchSuggestGroupHead">
        <span>Areas</span>
        <span className="mapSearchSuggestOrigin">{originNote}</span>
      </p>
      {suggestions.areas.map((area, index) => (
        <div
          key={area.key}
          id={optionId(areaStartIndex + index)}
          role="option"
          aria-selected={safeActive === areaStartIndex + index}
          className={`mapSearchSuggestRow${safeActive === areaStartIndex + index ? " isActive" : ""}`}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => activate({ type: "area", item: area })}
          onPointerEnter={() => chooseActiveIndex(areaStartIndex + index)}
        >
          <span className="mapSearchSuggestRowMain">
            <MapPin size={16} aria-hidden="true" className="mapSearchSuggestRowIcon" />
            <span className="mapSearchSuggestRowName">{area.name}</span>
            {area.contextLabel ? (
              <span className="mapSearchSuggestBorough">{area.contextLabel}</span>
            ) : null}
            {/* No coverage chip here. A suggestion row is a place to
                fly to, and the chip read "Plan with warnings" beside
                every second name: planning words a reader cannot act
                on, taking the width the name needs. The coverage still
                travels with the pick (activate below) and the area
                sheet says it there, where planning is the question. */}
          </span>
          {area.distanceLabel ? (
            <span className="mapSearchSuggestDistance">{area.distanceLabel}</span>
          ) : null}
        </div>
      ))}
    </div>
  ) : null;

  const localGroups = venuesLead ? <>{pubGroup}{indexedVenueGroup}{areaGroup}</> : <>{areaGroup}{pubGroup}{indexedVenueGroup}</>;
  const field: SearchFieldBinding["input"] = {
    role: "combobox",
    "aria-expanded": showPanel,
    "aria-controls": listboxId,
    "aria-describedby": showEmptyLine ? emptyStateId : undefined,
    "aria-autocomplete": "list",
    "aria-activedescendant": safeActive >= 0 ? optionId(safeActive) : undefined,
    "aria-busy": searchBusy,
    onChange: changeQuery,
    onFocus: ensureSearchIndex,
    onBlur: cancelPendingEnter,
    onClick: () => setToolbarFocused(true),
    onKeyDown: handleKeyDown,
  };
  useImperativeHandle(bindField, () => ({ input: field, liveAnnouncement }));

  const results = (
    <>
      {showPanel ? (
        <div className="mapSearchSuggestPanel">
          {mode === "toolbar" ? (
            <div className="mapSearchSuggestPanelHead">
              <span>Search results</span>
              <IconButton
                variant="ghost"
                aria-label="Close search results"
                onMouseDown={(event) => event.preventDefault()}
                onClick={dismissToolbarResults}
              >
                <X size={16} aria-hidden="true" />
              </IconButton>
            </div>
          ) : null}
          <MapSearchPostcodeRecovery query={trimmed} areaNames={missAreaNames} hasResults={hasResults}
            stationsLoading={stationsLoading} busy={searchBusy} onChooseArea={() => onQueryChange("")} />
          {querySettled && priceResults}
          <div className="mapSearchSuggestScroll">
            {heading && !drinks.length ? <p className="mapSearchSuggestEmpty" role="status">{heading}</p> : null}
            <div id={listboxId} role="listbox" aria-label="Search suggestions" onPointerDown={onPointerDown}>
              <MapSearchDrinkSuggestions drinks={drinks} heading={heading} optionId={optionId} active={safeActive}
                highlight={chooseActiveIndex} onPick={(item) => activate({ type: "drink", item })} />
              {indexedCities.length > 0 ? (
                <div role="group" aria-label="Cities" className="mapSearchSuggestGroup">
                  <p className="mapSearchSuggestGroupHead">
                    <span>Cities</span>
                  </p>
                  {indexedCities.map((city, offset) => {
                    const index = drinks.length + offset;
                    return (
                      <div
                        key={city.id}
                        id={optionId(index)}
                        role="option"
                        aria-selected={safeActive === index}
                        className={`mapSearchSuggestRow${safeActive === index ? " isActive" : ""}`}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => activate({ type: "city", item: city })}
                        onPointerEnter={() => chooseActiveIndex(index)}
                      >
                        <span className="mapSearchSuggestRowMain">
                          <MapPin size={16} aria-hidden="true" className="mapSearchSuggestRowIcon" />
                          <span className="mapSearchSuggestRowName">{city.name}</span>
                          <span className="mapSearchSuggestBorough">City map</span>
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {!placesLead && localGroups}
              {suggestions.places.length > 0 ? (
                <div
                  role="group"
                  aria-label={UK_PLACE_SEARCH_GROUP_LABEL}
                  className="mapSearchSuggestGroup"
                >
                  <p className="mapSearchSuggestGroupHead">
                    <span>{UK_PLACE_SEARCH_GROUP_LABEL}</span>
                  </p>
                  {suggestions.places.map((place, offset) => {
                    const index = placeStartIndex + offset;
                    return (
                      <div
                        key={place.key}
                        id={optionId(index)}
                        role="option"
                        aria-selected={safeActive === index}
                        className={`mapSearchSuggestRow${safeActive === index ? " isActive" : ""}`}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => activate({ type: "place", item: place })}
                        onPointerEnter={() => chooseActiveIndex(index)}
                      >
                        <span className="mapSearchSuggestRowMain">
                          <MapPin size={16} aria-hidden="true" className="mapSearchSuggestRowIcon" />
                          <span className="mapSearchSuggestRowName">{place.name}</span>
                          {place.contextLabel ? (
                            <span className="mapSearchSuggestBorough">{place.contextLabel}</span>
                          ) : null}
                          {place.description ? (
                            <span className="mapSearchSuggestDescription">{place.description}</span>
                          ) : null}
                        </span>
                        <span className="mapSearchSuggestMeta">
                          {place.distanceLabel ? (
                            <span className="mapSearchSuggestDistance">{place.distanceLabel}</span>
                          ) : null}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {placesLead && localGroups}
              {mergedUkBasePubs.length > 0 ? (
                <div
                  role="group"
                  aria-label={pubGroupLabel}
                  className="mapSearchSuggestGroup"
                >
                  <p className="mapSearchSuggestGroupHead">
                    <span>{pubGroupLabel}</span>
                  </p>
                  {mergedUkBasePubs.map((pub, offset) => {
                    const index = ukBaseStartIndex + offset;
                    return (
                      <div
                        key={pub.id}
                        id={optionId(index)}
                        role="option"
                        data-venue-id={pub.id}
                        aria-selected={safeActive === index}
                        className={`mapSearchSuggestRow${safeActive === index ? " isActive" : ""}`}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => activate({ type: "ukBase", item: pub })}
                        onPointerEnter={() => chooseActiveIndex(index)}
                      >
                        <span className="mapSearchSuggestRowMain">
                          <span className="mapSearchSuggestRowName">{pub.name}</span>
                          {pub.address ? (
                            <span className="mapSearchSuggestDescription">{reviewedBaseClub(pub.id) ? "Club · " : ""}{pub.address}</span>
                          ) : null}
                        </span>
                        <MapSearchVenueMeta
                          price={drinkPrices?.get(pub.id)}
                          drinkCategory={drinkCategory}
                          distance={"distanceLabel" in pub ? pub.distanceLabel : undefined}
                        />
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {/* Empty state lives inside the listbox so the combobox panel keeps a
                  non-zero accessible surface on a miss (Enter must not collapse it). */}
              {showEmptyLine && readFailed ? (
                <div id={emptyStateId} className="mapSearchSuggestEmpty" role="presentation" onMouseDown={(event) => event.preventDefault()}>
                  <ReadUnavailable subject={UNREAD_SEARCH_SUBJECT} onRetry={retrySearch} />
                </div>
              ) : showEmptyLine ? (
                <div
                  id={emptyStateId}
                  className="mapSearchSuggestEmpty"
                  data-testid="map-search-no-results"
                  role="presentation"
                >
                  <p className="mapSearchSuggestEmptyTitle">{message}</p>
                  <MapSearchMissRecovery query={trimmed} areaNames={missAreaNames} onChooseArea={() => onQueryChange("")} />
                </div>
              ) : null}
            </div>
            <LondonMapGuides summary={summary} cityId={cityId} query={trimmed} includeLocalResults={includeLocalResults}
              station={stationGuide} nearbyLink={nearby ? nearbyLink : undefined} />
            <MapSearchPalHandoff query={trimmed} settled={!searchBusy} noResults={showEmptyLine} />
          </div>
        </div>
      ) : null}
    </>
  );
  if (bindField) return results;
  return (
    <div
      className={`mapSearchSuggest mapSearchSuggest--${mode}`}
      ref={rootRef}
      onBlur={(event) => {
        if (mode === "toolbar" && !event.currentTarget.contains(event.relatedTarget)) setToolbarFocused(false);
      }}
    >
      {mode === "overlay" ? <DiscoveryIntentChoices surface="explore-search" cityId={cityId} /> : null}
      <SearchField {...field} id={id} value={query} label={pints ? PINT_SEARCH_LABEL : undefined} placeholder={mapSearchFieldPlaceholder(placeholder, pints)} autoFocus={mode === "overlay"} />
      {results}
      <MapSearchStatus message={liveAnnouncement} />
    </div>
  );
}
