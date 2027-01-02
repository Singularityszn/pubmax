"use client";

import UkPriceTotalsLine from "@/components/UkPriceTotalsLine";
import { MapPricesReadContext, useUkPriceTotals } from "@/components/map/mapPricesReadContext";
import LondonMapGuides from "@/components/map/LondonMapGuides";
import MapSearchMissRecovery, { MapSearchPalHandoff, MapSearchPostcodeRecovery } from "@/components/map/MapSearchMissRecovery";

import { ICON_SIZE } from "@/lib/iconScale";
import { MapPin, X } from "lucide-react";
import { Fragment, useCallback, useContext, useId, useImperativeHandle, useRef, useState, type ReactNode } from "react";

import { useMapSearchKeyboard, type usePendingMapEnter } from "@/components/map/useMapSearchKeyboard";
import { IconButton } from "@/components/ui/icon-button";
import ReadUnavailable from "@/components/ui/read-unavailable";
import { SearchField } from "@/components/ui/search-field";
import DiscoveryIntentChoices from "@/components/discovery/DiscoveryIntentChoices";
import { trackEvent } from "@/lib/analytics";
import type { CityId } from "@/lib/cities";
import { nearHotelHref } from "@/lib/hotels";
import type { MapSearchIndexResult } from "@/lib/mapSearchIndex";
import {
  mapSearchDuplicateVenueQualifier, type MapSearchAreaOption, type PlaceSuggestion, UK_PLACE_SEARCH_GROUP_LABEL,
} from "@/lib/mapSearchSuggest";
import { reviewedBaseClub } from "@/lib/ukBaseClubs";
import { exactSearchOption, useMapSearchOptions, type FlatItem } from "./useMapSearchOptions";
import type { LeaveMap } from "@/components/map/pubmap/useReplaceRouteQuestion";
import type { Locality } from "@/lib/localities";
import type { UkBasePub } from "@/lib/ukBasePubs";
import type { UkPlace } from "@/lib/ukPlaceSearch";
import type { Venue } from "@/lib/venues";
import { venueKindLabel } from "@/lib/venueKindFilters";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { MapSearchVenueMeta } from "@/components/map/MapSearchPriceResults";
import type { MapLensPrice } from "@/lib/mapExperienceLens";
import { defaultSearchIndex, pintChoiceQuery, PINT_SEARCH_LABEL } from "@/lib/mapSearchPints";
import { UNREAD_SEARCH_SUBJECT } from "@/components/map/useMapSearchMiss";
import MapSearchStatus from "@/components/map/MapSearchStatus";
import MapSearchDrinkSuggestions, { mapSearchFieldPlaceholder } from "@/components/map/MapSearchDrinkSuggestions";

import HotelSuggestions from "./HotelSuggestions";
import { PlaceMenuSuggestions } from "./PlaceMenuSuggestions";
import "./mapSearchSuggest.css";

function itemKey({ type, item }: FlatItem) {
  if (type === "area") return `area:${item.slug}`;
  if (type === "place") return `place:${item.key}`;
  return `${type === "indexedVenue" ? "pub" : type}:${item.id}`;
}

function enterTarget(query: string, results: ReturnType<typeof useMapSearchOptions>, venues: Venue[], pricedCity: CityId | null) {
  if (!query) return undefined;
  const { items, drinks, suggestions, menusFailed, menuPlaces, readFailed } = results;
  const first = items[defaultSearchIndex(items.length, drinks.length)];
  if (!pricedCity && !menusFailed && !menuPlaces.length) return first;
  // Local results can put a partial name above an exact match in another city.
  // Honour an exact match in either case. Only use a prefix after a full read.
  const exactArea = suggestions.exactArea ? suggestions.areas[0] : undefined;
  const isExact = (row: FlatItem) => exactSearchOption(row, query, venues, exactArea);
  // "guinness" asks for the drink. Only a pub or area here with that whole name comes first.
  if (pricedCity) return items.find((row) => isExact(row) && !(row.type === "indexedVenue" && row.item.cityId !== pricedCity));
  const exact = items.find(isExact);
  const partialRead = menusFailed || (readFailed && first?.type === "menu");
  return exact ?? (partialRead ? undefined : first);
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
  /** Escape on the field: close the search overlay. */
  onClose?: () => void;
  /** The answer to a drink or price question, shown above the name results. */
  priceResults?: ReactNode;
  /** Where Enter goes when `priceResults` answers: the compared beer, or the map the search already priced. */
  priceAnswer?: { loading: boolean; ready: boolean; compare?: () => void };
};

export default function MapSearchSuggest(props: MapSearchSuggestProps) {
  const {
    id, bindField, pendingEnter, mode = "overlay", cityId, query: mapQuery, inputQuery: query = mapQuery,
    onQueryChange, venues, drinkCategory, drinkPrices, includeLocalResults = true, placeholder,
    onSelectVenue, onSelectUkBasePub, onSelectPlace, onSelectCity, leaveMap, onFlyToArea,
    onClose, priceResults = null, priceAnswer,
  } = props;
  const summary = useContext(MapPricesReadContext);
  const priceTotals = useUkPriceTotals();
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

  const panelEnabled = mode === "overlay" || toolbarFocused;
  const nearbyLink = useRef<HTMLAnchorElement>(null);
  const options = useMapSearchOptions(props, panelEnabled);
  const {
    items, querySettled, searchIndexLoading, trimmed, nearby, groupOrder, venuesLead, stationGuide,
    searchIndex, ensureSearchIndex, stationsLoading, missAreaNames, pints, drinks, heading, hotelMatches, menuPlaces,
    indexedCities, suggestions, currentCityVenueItems, crossCityIndexedVenues, mergedUkBasePubs,
    pubGroupLabel, duplicateVenueLabels, showPanel, hasResults, searchBusy, readFailed, showEmptyLine,
    liveAnnouncement, message, onPointerDown, retryNational, menusFailed,
  } = options;

  const activate = useCallback(
    (entry: FlatItem | undefined) => {
      if (!querySettled) return;
      if (!entry) {
        if (priceAnswer?.ready) {
          closeToolbarPanel();
          (priceAnswer.compare ?? onClose)?.();
          return;
        }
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
      } else if (entry.type === "ukBase" || entry.type === "menu" || entry.type === "hotel") {
        const follow = (path: string, label: string) => {
          const { href } = new URL(path, window.location.origin);
          const go = () => window.location.assign(href);
          if (leaveMap) leaveMap(label, go);
          else go();
        };
        if (entry.type === "hotel") {
          follow(nearHotelHref(entry.item.id), entry.item.name);
        } else if (entry.type === "menu") {
          follow("/pubs/" + encodeURIComponent(entry.item.id), entry.item.name);
        } else if ("href" in entry.item) {
          follow(entry.item.href, "UK and Ireland");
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
    [closeToolbarPanel, leaveMap, onClose, priceAnswer, onFlyToArea, onQueryChange, onSelectCity, onSelectPlace, onSelectUkBasePub, onSelectVenue, querySettled, trimmed],
  );

  const { chooseActiveIndex, safeActive, handleKeyDown, cancelPendingEnter } = useMapSearchKeyboard({
    query, onQueryChange, querySettled, items, itemKey, activate, mode, setToolbarFocused, onClose, pendingEnter,
    searchIndexLoading: searchIndexLoading || Boolean(priceAnswer?.loading),
    defaultItem: enterTarget(trimmed, options, venues, priceAnswer?.ready ? cityId : null),
  });

  // Typing invalidates the highlight — reset it in the change handler (an event,
  // never an effect) so the list and its active row can't drift out of sync.
  const changeQuery = useCallback(
    (next: string) => {
      ensureSearchIndex("typing");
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
    <div role="group" aria-label="Pubs in other cities" className="mapSearchSuggestGroup">
      <p className="mapSearchSuggestGroupHead">
        <span>Pubs in other cities</span>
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

  const placeGroup = suggestions.places.length > 0 ? (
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
  ) : null;
  const ukBaseGroup = mergedUkBasePubs.length > 0 ? (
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
  ) : null;
  const localGroups = venuesLead ? <>{pubGroup}{indexedVenueGroup}{areaGroup}</> : <>{areaGroup}{pubGroup}{indexedVenueGroup}</>;
  const menuGroup = (
    <PlaceMenuSuggestions places={menuPlaces} start={items.findIndex((entry) => entry.type === "menu")}
      active={safeActive} highlight={chooseActiveIndex} optionId={optionId}
      onPick={(item) => activate({ type: "menu", item })} />
  );
  const hotelGroup = (
    <HotelSuggestions matches={hotelMatches} start={items.findIndex((entry) => entry.type === "hotel")}
      active={safeActive} highlight={chooseActiveIndex} optionId={optionId}
      onPick={(item) => activate({ type: "hotel", item })} />
  );
  const groups = { local: localGroups, places: placeGroup, base: ukBaseGroup, menus: menuGroup, hotels: hotelGroup };
  const field: SearchFieldBinding["input"] = {
    role: "combobox",
    "aria-expanded": showPanel,
    "aria-controls": listboxId,
    "aria-describedby": showEmptyLine ? emptyStateId : undefined,
    "aria-autocomplete": "list",
    "aria-activedescendant": safeActive >= 0 ? optionId(safeActive) : undefined,
    "aria-busy": searchBusy,
    onChange: changeQuery,
    onFocus: () => ensureSearchIndex(),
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
                <X size={ICON_SIZE.control} aria-hidden="true" />
              </IconButton>
            </div>
          ) : null}
          <MapSearchPostcodeRecovery query={trimmed} areaNames={missAreaNames} hasResults={hasResults}
            stationsLoading={stationsLoading} busy={searchBusy} onChooseArea={() => onQueryChange("")} />
          {querySettled && priceResults}
          <div className="mapSearchSuggestScroll">
            {mode === "toolbar" && !trimmed && !priceResults ? <UkPriceTotalsLine totals={priceTotals} className="mapSearchSuggestTotals" /> : null}
            {heading && !drinks.length ? <p className="mapSearchSuggestEmpty" role="status">{heading}</p> : null}
            {menusFailed && (
              <p className="mapSearchSuggestEmpty" role="status">
                Couldn&apos;t load drinks menus. Search again.
              </p>
            )}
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

              {groupOrder.map((key) => <Fragment key={key}>{groups[key]}</Fragment>)}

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
