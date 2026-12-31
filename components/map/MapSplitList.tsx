"use client";

import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import type * as maplibregl from "maplibre-gl";

import type { CoffeePilotListRow } from "@/lib/coffeePilot";

import { venueListPicture } from "./venueListPicture";
import PriceBadge from "@/components/PriceBadge";
import CheaperNowList, { CheaperNowMark } from "@/components/map/CheaperNowList";
import MapPriceAreas, { useMapPriceAreas } from "@/components/map/MapPriceAreas";
import CompactVenuePrice, { isStandaloneAmount } from "@/components/map/CompactVenuePrice";
import type { VenueSignal } from "@/lib/venueSignal";
import { Button } from "@/components/ui/button";
import {
  drinkLensCoverageNote,
  type CategoryPriceIndexStatus,
  type MapLensPrice,
} from "@/lib/mapExperienceLens";
import {
  MAP_SPLIT_LIST_DEBOUNCE_MS,
  MAP_SPLIT_LIST_PAGE_SIZE,
  buildMapSplitListGroups,
  mapSplitListFacts,
  mapSplitListMembershipKey,
  mapSplitListVenues,
  pageMapSplitListGroups,
  type MapSplitListRow,
  type MapSplitListSort,
} from "@/lib/mapSplitList";
import { mapPriceAreasStatus, type MapPriceArea } from "@/lib/mapPriceAreas";
import { useEuroLimit } from "./usePintBudgetChoices";
import { MAP_SPLIT_LIST_ID } from "@/lib/mapSplitListFocus";
import {
  pintOrderNote,
  VENUE_LIST_READ_FAILED,
  type LondonRestaurantListModel,
  type UkBasePubListModel,
} from "@/lib/mapVenueList";
import { priceBand, priceBandAreaForVenue, priceBandClass } from "@/lib/priceBand";
import type { UkBasePub, UkBaseStreamStatus } from "@/lib/ukBasePubs";
import { drinkNounInSentence } from "@/lib/drinkBrands";
import { useDebouncedValue } from "@/lib/useDebouncedValue";
import { FOCUS_TRAP_EXEMPT_ATTRIBUTE } from "@/lib/useFocusTrap";
import type { Venue } from "@/lib/venues";
import type { ZonePintIndex } from "@/lib/zones";

import { useMapSplitListPointerHold } from "./useMapSplitListPointerHold";
import { useMapSplitListInspectionHold } from "./useMapSplitListInspectionHold";
import { formatLogNearbyDistance } from "@/lib/mapLogIntent";

import { MAP_LIST_COUNTING, MapSplitListHeadline } from "./MapSplitListOpening";
import "./mapSplitList.css";

type Point = { lng: number; lat: number };

const NO_CAFES: readonly CoffeePilotListRow[] = [];

/** The slice of the live MapLibre map the halo needs, so a test can hand in its own. */
export type MapSplitListMap = Pick<maplibregl.Map, "getContainer" | "project" | "on" | "off">
  & Partial<Pick<maplibregl.Map, "loaded" | "isMoving">>;

/** What the list held when "Search as I move the map" was switched off. */
type HeldView = {
  key: string;
  euroLimit?: number | null;
  venueIds: ReadonlySet<string>;
  cafeIds: ReadonlySet<string>;
  basePubs: UkBasePubListModel["rows"];
  restaurants: LondonRestaurantListModel["rows"];
  viewportCenter: [number, number] | null;
};

type LiveView = {
  venues: readonly Venue[];
  cafes: readonly CoffeePilotListRow[];
  basePubs: UkBasePubListModel["rows"];
  restaurants: LondonRestaurantListModel["rows"];
  viewportCenter: [number, number] | null;
  contextKey: unknown;
};

function liveViewKey(view: LiveView): string {
  return mapSplitListMembershipKey({
    venueIds: view.venues.map((venue) => venue.id),
    cafeIds: view.cafes.map((row) => row.id),
    basePubIds: view.basePubs.map((row) => row.id),
    restaurantIds: view.restaurants.map((row) => row.id),
  });
}

/**
 * The ring that marks a row's pin on the map while the reader points at the
 * row or moves the keyboard onto it. A DOM mark over the canvas, placed through
 * the map's own projection and moved with the camera; it paints nothing into
 * the map's style, so the pin and basemap styling stay the canvas's own. The
 * halo stays in a ref, so moving it does not require a React render.
 */
function usePinHalo(map: MapSplitListMap | null) {
  const haloRef = useRef<{ point: Point | null; place: () => void } | null>(null);
  useEffect(() => {
    if (!map) return;
    const container = map.getContainer();
    const element = container.ownerDocument.createElement("div");
    element.className = "mapSplitListHalo";
    element.setAttribute("aria-hidden", "true");
    element.hidden = true;
    container.appendChild(element);
    const halo = {
      point: null as Point | null,
      place: () => {
        const point = halo.point;
        if (!point || !Number.isFinite(point.lng) || !Number.isFinite(point.lat)) {
          element.hidden = true;
          return;
        }
        let projected: { x: number; y: number };
        try {
          projected = map.project([point.lng, point.lat]);
        } catch {
          element.hidden = true;
          return;
        }
        element.hidden = false;
        element.style.transform = `translate(${projected.x}px, ${projected.y}px)`;
      },
    };
    map.on("move", halo.place);
    haloRef.current = halo;
    return () => {
      map.off("move", halo.place);
      element.remove();
      haloRef.current = null;
    };
  }, [map]);
  const show = useCallback((point: Point) => {
    const halo = haloRef.current;
    if (!halo) return;
    halo.point = point;
    halo.place();
  }, []);
  const hide = useCallback(() => {
    const halo = haloRef.current;
    if (!halo) return;
    halo.point = null;
    halo.place();
  }, []);
  return useMemo(() => ({ show, hide }), [hide, show]);
}

/**
 * Reusing row nodes across delayed reorders causes layout shifts.
 * A changed row-ID sequence therefore replaces the list.
 */
function useNewListGeneration(rows: readonly MapSplitListRow[]): number {
  const order = useMemo(() => rows.map((row) => row.id).join("\u0000"), [rows]);
  const [drawn, setDrawn] = useState({ order, generation: 0 });
  if (drawn.order !== order) setDrawn({ order, generation: drawn.generation + 1 });
  return drawn.generation;
}

function RowPrice({ row }: { row: MapSplitListRow }) {
  const price = row.price;
  if (!price?.figure || price.anchor) return null;
  const band = priceBand(price.bandGbp, priceBandAreaForVenue(row.id, row));
  return price.observed ? (
    <PriceBadge band={band}>
      {price.figure}
    </PriceBadge>
  ) : (
    <strong className={priceBandClass(band) || undefined}>{price.figure}</strong>
  );
}

function rowTrustLine(row: MapSplitListRow): string {
  if (!row.price) return row.unpricedLabel ?? "";
  return row.price.caption;
}

/**
 * Readiness describes the current view. Later shard retries can change its
 * rows again, so consumers must not treat readiness as a stable row identity.
 */
function rowsSettled(
  loaded: boolean,
  viewLanding: boolean,
  readCaughtUp: boolean,
  rowsCurrent: boolean,
): boolean {
  return loaded && !viewLanding && readCaughtUp && rowsCurrent;
}

type EmptyListState = "failed" | "awaiting" | "unavailable" | "zoom" | "nothing";

const EMPTY_LIST_STATUS: Record<EmptyListState, string> = {
  failed: VENUE_LIST_READ_FAILED.status,
  awaiting: MAP_LIST_COUNTING,
  unavailable: "Couldn't load more pubs",
  zoom: "Zoom in to list pubs",
  nothing: "Nothing in view",
};

/**
 * Why a view lists nothing. "Nothing in view" is a claim about the view, so it
 * waits until the list's read of this view has answered, and a venue read that
 * failed never answered it. Below the base
 * layer's gate a loaded view with no curated pub has nothing to count yet, so
 * it says how to get a list rather than counting for ever.
 */
function emptyListState(
  venueDataFailed: boolean,
  loaded: boolean,
  answered: boolean,
  ukBaseStatus: UkBaseStreamStatus | undefined,
): EmptyListState {
  if (venueDataFailed) return "failed";
  if (ukBaseStatus === "unavailable") return "unavailable";
  if (loaded && ukBaseStatus === "zoom_required") return "zoom";
  if (ukBaseStatus === "loading" || !answered) return "awaiting";
  return "nothing";
}

/** How the rows are ordered, as the count line says it. */
function listOrderLabel(sort: MapSplitListSort, reader: Point | null): string {
  if (sort === "cheapest") return "cheapest first";
  return reader ? "nearest you first" : "nearest first";
}

/** The count line: how many places the list holds, or why it holds none. */
function listStatusLine(
  total: number,
  emptyState: EmptyListState | null,
  fromLastSearch: boolean,
  order: string,
): string {
  if (emptyState !== null) return EMPTY_LIST_STATUS[emptyState];
  const places = `${total.toLocaleString("en-GB")} ${total === 1 ? "place" : "places"}`;
  return `${places}${fromLastSearch ? " from your last search" : " in view"}, ${order}`;
}

const GROUP_TITLES = {
  venue: "Pubs and bars with prices",
  cafe: "Cafés with prices",
  base: "Other pubs and bars",
  restaurant: "Restaurants · no price",
  all: "Places",
} as const;

/**
 * THE LIST BESIDE THE MAP. From 1024px, Explore lists the venues in the
 * current map view in a column on the left while the map fills the right, and
 * the two move together. Update timing follows the split-view rule in
 * docs/rules/components-sheets-chrome-and-navigation.md. A row the reader
 * points at rings its pin, and a click opens the venue sheet through the same
 * handler a pin tap uses.
 *
 * It is also the keyboard and screen-reader parallel to the canvas pins at
 * these widths (WCAG 2.1.1), the job List view does below 1024px: every venue
 * in view is a real button, the rows are one tab stop moved with the arrow
 * keys, and the Layers "List view" action hands focus here. It is an exempt
 * surface of the venue drawer's focus trap, so another pub can be opened while
 * one is open (components/AGENTS.md, the exempt-surface rule).
 */
export default function MapSplitList({
  cityName,
  visibleVenues,
  filteredVenues,
  ukBaseModel,
  restaurantModel,
  cafes = NO_CAFES,
  filteredCafes = NO_CAFES,
  ukBaseStatus = "ready",
  venueSignals,
  lensPrices = null,
  lensNoun = null,
  lensStatus = "ready",
  drinkList = false,
  maxDrinkPence = null,
  favoritePint = null,
  zoneIndex = null,
  viewportCenter,
  reader,
  loaded,
  venueDataFailed = false,
  onRetryVenueData,
  onRetryPrices,
  viewLanding,
  detailOpen = false,
  filterState,
  map,
  onSelectVenue,
  onSelectUkBasePub,
  onPrefetchVenue,
  onSelectPriceArea,
  sidebarFeatures,
}: {
  cityName: string;
  /** The curated venues the map projects inside the view, through every map filter. */
  visibleVenues: readonly Venue[];
  /** Every curated venue through the map filters, in view or not (for a held view). */
  filteredVenues: readonly Venue[];
  ukBaseModel: UkBasePubListModel;
  restaurantModel: LondonRestaurantListModel;
  /** The pilot cafes in view under the coffee lens, already through the cap. */
  cafes?: readonly CoffeePilotListRow[];
  /** Every pilot cafe through the lens and cap, in view or not (for a held view). Empty off the coffee lens. */
  filteredCafes?: readonly CoffeePilotListRow[];
  ukBaseStatus?: UkBaseStreamStatus;
  /** The UNMERGED Pint Drop signal the venue sheet reads. */
  venueSignals: ReadonlyMap<string, VenueSignal>;
  lensPrices?: ReadonlyMap<string, MapLensPrice> | null;
  lensNoun?: string | null;
  lensStatus?: CategoryPriceIndexStatus;
  drinkList?: boolean;
  maxDrinkPence?: number | null;
  favoritePint?: string | null;
  /** The published fare-zone medians (lib/zonePriceEstimate.ts). */
  zoneIndex?: ZonePintIndex | null;
  viewportCenter: [number, number] | null;
  reader: Point | null;
  /** The venue index and the view's projection have both landed for this city. */
  loaded: boolean;
  /** The owner's venue index read refused, so the curated pubs are missing, not absent. */
  venueDataFailed?: boolean;
  /** Asks the owner to read the venue index again. */
  onRetryVenueData?: () => void;
  /** Set only after the drink's price read failed: reads those prices again. */
  onRetryPrices?: () => void;
  /** The view's own shards are still on their way, so the venues in view are a partial set. */
  viewLanding: boolean;
  detailOpen?: boolean;
  filterState?: object;
  /** The live map, for the halo; null until the canvas hands it over. */
  map: MapSplitListMap | null;
  onSelectVenue: (id: string) => void;
  onSelectUkBasePub: (pub: UkBasePub) => void;
  onPrefetchVenue: (id: string) => void;
  /** Zooms the map to an area. Without it a zoomed-out list gives zoom guidance alone. */
  onSelectPriceArea?: (area: MapPriceArea) => void;
  sidebarFeatures?: ReactNode;
}) {
  const [sort, setSort] = useState<MapSplitListSort>("nearest");
  const [followMap, setFollowMap] = useState(true);
  const [held, setHeld] = useState<HeldView | null>(null);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [pointerInside, setPointerInside] = useState(false);
  // The controls never move, so a pointer resting on them must not freeze the rows below.
  const [pointerOnControls, setPointerOnControls] = useState(false);
  // A keyboard reader on a row must not lose it when a new list draws without it.
  const [keyboardInRows, setKeyboardInRows] = useState(false);
  if (!loaded && keyboardInRows) setKeyboardInRows(false);
  const halo = usePinHalo(map);
  const pointedIdRef = useRef<string | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const focusAfterMoreRef = useRef<number | null>(null);
  const focusedRowIdRef = useRef<string | null>(null);
  const restoringFocusRef = useRef(false);
  const euro = useEuroLimit();
  const releaseKey = useMemo(() => ({ cityName, filterState, drinkList, lensNoun, maxDrinkPence, favoritePint, euro: euro.limit }),
    [cityName, filterState, drinkList, lensNoun, maxDrinkPence, favoritePint, euro.limit]);

  // The view, as it stood once the camera stopped settling. A pan can settle
  // several times in a row, and the list re-reads once.
  const live = useMemo<LiveView>(
    () => ({
      venues: visibleVenues,
      cafes,
      basePubs: ukBaseModel.rows,
      restaurants: restaurantModel.rows,
      viewportCenter,
      contextKey: releaseKey,
    }),
    [cafes, restaurantModel.rows, ukBaseModel.rows, viewportCenter, visibleVenues, releaseKey],
  );
  const hasRows = live.venues.length + live.cafes.length + live.basePubs.length + live.restaurants.length > 0;
  const settled = useDebouncedValue(live, MAP_SPLIT_LIST_DEBOUNCE_MS, hasRows);
  const settledKey = useMemo(() => liveViewKey(settled), [settled]);
  const liveKey = useMemo(() => liveViewKey(live), [live]);
  const holdView = useCallback(
    (view: LiveView, key: string): HeldView => ({
      key, euroLimit: euro.limit,
      venueIds: new Set(view.venues.map((venue) => venue.id)),
      cafeIds: new Set(view.cafes.map((row) => row.id)),
      basePubs: view.basePubs,
      restaurants: view.restaurants,
      viewportCenter: view.viewportCenter,
    }),
    [euro.limit],
  );

  if (held && held.euroLimit !== euro.limit) setHeld(holdView(live, liveKey));
  const shownView: HeldView | null = followMap ? null : held;
  const venues = useMemo(
    () =>
      mapSplitListVenues({
        followMap: shownView === null,
        visible: settled.venues,
        filtered: filteredVenues,
        heldIds: shownView?.venueIds ?? null,
      }),
    [filteredVenues, settled.venues, shownView],
  );
  const liveGroups = useMemo(
    () =>
      buildMapSplitListGroups({
        venues,
        cafes: shownView ? filteredCafes.filter((row) => shownView.cafeIds.has(row.id)) : settled.cafes,
        basePubs: shownView?.basePubs ?? settled.basePubs,
        restaurants: shownView?.restaurants ?? settled.restaurants,
        venueSignals,
        lensPrices,
        lensNoun,
        lensStatus,
        favoritePint,
        zoneIndex,
        viewportCenter: shownView ? shownView.viewportCenter : settled.viewportCenter,
        reader,
        sort: drinkList && lensPrices !== null ? "cheapest" : sort,
        drinkList,
        maxDrinkPence,
      }),
    [drinkList, venueSignals, favoritePint, filteredCafes, lensNoun, lensPrices, lensStatus, maxDrinkPence, reader, settled, shownView, sort, venues, zoneIndex],
  );

  const liveListKey = shownView?.key ?? settledKey;
  const liveHeldIsStale = shownView !== null && shownView.key !== liveKey;
  const liveOrder = listOrderLabel(drinkList && lensPrices !== null ? "cheapest" : sort, reader);
  const liveCoverageNote =
    lensPrices !== null ? drinkLensCoverageNote(lensNoun ? drinkNounInSentence(lensNoun) : "this view", lensStatus) : null;
  const latestBaseRows = useMemo(() => new Map(ukBaseModel.rows.map((row) => [row.id, row])), [ukBaseModel.rows]);
  const {
    displayed: pointerView,
    release: releasePointerView,
  } = useMapSplitListPointerHold({
    current: {
      groups: liveGroups,
      key: liveListKey,
      order: liveOrder,
      coverageNote: liveCoverageNote,
      heldIsStale: liveHeldIsStale,
    },
    pointerInside: keyboardInRows || (pointerInside && !pointerOnControls),
    loaded,
    releaseKey,
    canHold: settled.contextKey === releaseKey,
  });
  const { displayed: { groups, key: listKey, order, coverageNote, heldIsStale }, release: releaseInspection } =
    useMapSplitListInspectionHold({ current: pointerView, detailOpen, releaseKey, map, scrollRef, viewSettled: !viewLanding && settled === live && pointerView.groups === liveGroups });

  // Moving the map asks for its new view, even with focus left on a row.
  useEffect(() => {
    if (!map || !keyboardInRows) return;
    const moved = (event: { originalEvent?: unknown }) => {
      if (event.originalEvent) setKeyboardInRows(false);
    };
    map.on("movestart", moved);
    return () => {
      map.off("movestart", moved);
    };
  }, [keyboardInRows, map]);

  // A new view starts at its first page again.
  const [limit, setLimit] = useState(MAP_SPLIT_LIST_PAGE_SIZE);
  const [limitKey, setLimitKey] = useState(listKey);
  if (limitKey !== listKey) {
    setLimitKey(listKey);
    setLimit(MAP_SPLIT_LIST_PAGE_SIZE);
  }
  const paged = useMemo(() => pageMapSplitListGroups(groups, limit), [groups, limit]);
  const shownRows = useMemo(
    () => paged.orderedRows ?? [...paged.venues, ...paged.cafes, ...paged.basePubs, ...paged.restaurants],
    [paged],
  );
  const generation = useNewListGeneration(shownRows);
  // The facts are read for the rows drawn, never for the whole view.
  const factsById = useMemo(
    () => new Map(shownRows.map((row) => [row.id, row.venue ? mapSplitListFacts(row.venue) : []])),
    [shownRows],
  );
  // ONE tab stop for the rows: the row last moved to, else the first.
  const tabStopId = shownRows.some((row) => row.id === activeId)
    ? activeId
    : (shownRows[0]?.id ?? null);

  // A row that left the list takes its halo with it.
  useEffect(() => {
    const pointed = pointedIdRef.current;
    if (pointed && !shownRows.some((row) => row.id === pointed)) {
      pointedIdRef.current = null;
      halo.hide();
    }
  }, [halo, shownRows]);

  // A new list keeps focus on a focused row that is still drawn.
  useLayoutEffect(() => {
    const id = focusedRowIdRef.current;
    const scroll = scrollRef.current;
    if (id === null || !scroll || scroll.contains(document.activeElement)) return;
    focusedRowIdRef.current = null;
    restoringFocusRef.current = true;
    Array.from(scroll.querySelectorAll<HTMLElement>("[data-split-row]"))
      .find((row) => row.dataset.venueId === id)
      ?.focus();
    restoringFocusRef.current = false;
  }, [generation]);

  // "Show more" hands focus to the first row it revealed.
  useEffect(() => {
    const index = focusAfterMoreRef.current;
    if (index === null) return;
    focusAfterMoreRef.current = null;
    const rows = scrollRef.current?.querySelectorAll<HTMLElement>("[data-split-row]");
    rows?.[index]?.focus();
  }, [paged.shown]);

  const point = useCallback(
    (row: MapSplitListRow) => {
      pointedIdRef.current = row.id;
      halo.show({ lng: row.lng, lat: row.lat });
    },
    [halo],
  );
  const unpoint = useCallback(
    (row: MapSplitListRow) => {
      if (pointedIdRef.current !== row.id) return;
      pointedIdRef.current = null;
      halo.hide();
    },
    [halo],
  );
  const open = useCallback(
    (row: MapSplitListRow) => {
      if (row.group === "base" && row.basePub) {
        onSelectUkBasePub(row.basePub);
        return;
      }
      onSelectVenue(row.id);
    },
    [onSelectUkBasePub, onSelectVenue],
  );

  const onRowsKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    const rows = Array.from(
      scrollRef.current?.querySelectorAll<HTMLElement>("[data-split-row]") ?? [],
    );
    const index = rows.indexOf(event.target as HTMLElement);
    if (index === -1 || rows.length === 0) return;
    event.preventDefault();
    const next =
      event.key === "ArrowDown"
        ? Math.min(index + 1, rows.length - 1)
        : event.key === "ArrowUp"
          ? Math.max(index - 1, 0)
          : event.key === "Home"
            ? 0
            : rows.length - 1;
    rows[next]?.focus();
  };

  const changeSort = (next: MapSplitListSort) => {
    releaseInspection();
    releasePointerView();
    if (next !== sort) {
      setLimit(MAP_SPLIT_LIST_PAGE_SIZE);
      if (scrollRef.current) scrollRef.current.scrollTop = 0;
    }
    setSort(next);
  };
  const toggleFollow = (next: boolean) => {
    releaseInspection();
    releasePointerView();
    setFollowMap(next);
    setHeld(next ? null : holdView(settled, settledKey));
  };
  const searchThisView = () => {
    releaseInspection();
    releasePointerView();
    setHeld(holdView(live, liveKey));
  };

  const busy = !rowsSettled(loaded, viewLanding, settled === live, groups === liveGroups);
  const readFailed = (line: string, onRetry = onRetryVenueData) => (
    <div className="mapSplitListEmpty mapSplitListFailed">
      <p>{line}</p>
      {onRetry ? <Button type="button" variant="secondary" onClick={onRetry}>Retry</Button> : null}
    </div>
  );
  const total = groups.total;
  const pricesFailed = total === 0 && drinkList && onRetryPrices !== undefined;
  const emptyState = total === 0 ? emptyListState(venueDataFailed, loaded, !busy, ukBaseStatus) : null;
  const areas = useMapPriceAreas(map, emptyState === "zoom" && onSelectPriceArea !== undefined);
  const notice = sort === "cheapest" && !busy && !venueDataFailed && ukBaseStatus === "ready"
    ? pintOrderNote(groups.orderedRows, (row) => row.price?.rankGbp != null || !!row.price?.figure || isStandaloneAmount(rowTrustLine(row)),
      (row) => row.basePub?.currency === "EUR") : null;
  const status = areas.length > 0 ? mapPriceAreasStatus(areas.length)
    : notice ?? listStatusLine(total, emptyState, shownView !== null, order);

  const renderGroup = (group: MapSplitListRow["group"] | "all", rows: MapSplitListRow[]) =>
    rows.length === 0 ? null : (
      <section
        className="mapSplitListGroup"
        aria-label={GROUP_TITLES[group]}
        key={group}
        data-fresh={generation > 0 || undefined}
      >
        <h3 className={group === "all" ? "sr-only" : "mapSplitListGroupTitle"}>{GROUP_TITLES[group]}</h3>
        <ul className="mapSplitListRows" aria-label={GROUP_TITLES[group]}>
          {rows.map((row) => {
            const facts = factsById.get(row.id) ?? [];
            const latestBase = row.group === "base" ? latestBaseRows.get(row.id) : undefined;
            const estimateLabel = !row.price && latestBase?.rankGbp == null && (row.basePub?.mapEstimateLabel || latestBase?.pub.mapEstimateLabel)
              ? latestBase?.priceLabel : undefined;
            const caption = estimateLabel ?? rowTrustLine(row);
            const amount = row.group === "base" && isStandaloneAmount(caption);
            return (
              <li key={row.id}>
                <button
                  type="button"
                  className="mapSplitListRow"
                  data-split-row=""
                  data-venue-id={row.id}
                  tabIndex={row.id === tabStopId ? 0 : -1}
                  onClick={() => open(row)}
                  onPointerEnter={() => {
                    point(row);
                    // Base pubs and pilot cafes have no venue record, so there is nothing to warm.
                    if (row.group === "venue" || row.group === "restaurant") onPrefetchVenue(row.id);
                  }}
                  onPointerLeave={() => unpoint(row)}
                  onFocus={(event) => {
                    focusedRowIdRef.current = row.id;
                    setActiveId(row.id);
                    // Closing a pub with the mouse hands focus back here. Only keyboard focus rings the pin.
                    if (event.currentTarget.matches(":focus-visible")) {
                      if (!restoringFocusRef.current) setKeyboardInRows(true);
                      point(row);
                    }
                    if (row.group === "venue" || row.group === "restaurant") onPrefetchVenue(row.id);
                  }}
                  onBlur={(event) => {
                    unpoint(row);
                    // Chrome also blurs a row as a new list removes it. Only a row still drawn lost focus.
                    const left = event.currentTarget;
                    queueMicrotask(() => {
                      if (!left.isConnected || focusedRowIdRef.current !== row.id) return;
                      focusedRowIdRef.current = null;
                      setKeyboardInRows(false);
                    });
                  }}
                >
                  <span className="mapSplitListRowMain">
                    <span>
                      <span aria-hidden="true">{venueListPicture(row.group === "venue" ? row.venue?.kind : row.group === "base" ? "pub" : row.group, row.price?.drinkCategory, row.price?.anchor?.label)} </span>
                      <span className="mapSplitListRowName">{row.name}</span>
                    </span>
                    {row.group === "venue" ? <CheaperNowMark signals={venueSignals} venueId={row.id} /> : null}
                    {facts.length > 0 ? (
                      <span className="mapSplitListRowFacts">{facts.join(" · ")}</span>
                    ) : null}
                  </span>
                  <span className="mapSplitListRowAside">
                    <RowPrice row={row} />
                    {amount ? <span className="mapSplitListRowTrust mapSplitListAmount">{caption}</span> : null}
                    {row.walkMinutes !== null ? (
                      <span className="mapSplitListRowWalk">{row.walkMinutes} min walk</span>
                    ) : row.distanceKm !== null ? (
                      <span className="mapSplitListRowWalk">{formatLogNearbyDistance(row.distanceKm)} from {row.distanceOrigin}</span>
                    ) : null}
                  </span>
                  {amount ? null : <span className="mapSplitListRowTrust">{row.price?.anchor && row.price.figure ? (
                    <CompactVenuePrice priceLabel={row.price.figure} anchor={row.price.anchor} className="mapSplitListAnchor" />
                  ) : caption}</span>}
                </button>
              </li>
            );
          })}
        </ul>
      </section>
    );

  return (
    <section
      id={MAP_SPLIT_LIST_ID}
      className="mapSplitList"
      aria-label={`${cityName} pubs in this view`}
      aria-busy={busy}
      aria-hidden={detailOpen || undefined}
      inert={detailOpen || undefined}
      tabIndex={-1}
      onPointerEnter={() => setPointerInside(true)}
      onPointerLeave={() => setPointerInside(false)}
      {...{ [FOCUS_TRAP_EXEMPT_ATTRIBUTE]: "" }}
    >
      <header className="mapSplitListHead">
        <MapSplitListHeadline status={status} />
        <div
          className="mapSplitListControls"
          onPointerEnter={() => setPointerOnControls(true)}
          onPointerLeave={() => setPointerOnControls(false)}
        >
          {(drinkList && lensPrices !== null) || emptyState === "zoom" ? null : <div className="mapSplitListSort" role="group" aria-label="Sort the list">
            <button
              type="button"
              className="mapSplitListSortChip"
              aria-pressed={sort === "cheapest"}
              onClick={() => changeSort("cheapest")}
            >
              Cheapest
            </button>
            <button
              type="button"
              className="mapSplitListSortChip"
              aria-pressed={sort === "nearest"}
              onClick={() => changeSort("nearest")}
            >
              Nearest
            </button>
          </div>}
          <label className="mapSplitListFollow">
            <input
              type="checkbox"
              checked={followMap}
              onChange={(event) => toggleFollow(event.currentTarget.checked)}
            />
            <span>Search as I move the map</span>
          </label>
        </div>
        {heldIsStale ? (
          <button type="button" className="mapSplitListSearchHere" onClick={searchThisView}>
            Show pubs in this view
          </button>
        ) : null}
        {coverageNote && !pricesFailed ? (
          <p className="mapSplitListNote" role="status">{coverageNote}</p>
        ) : null}
      </header>

      {sidebarFeatures ? <div className="mapSplitListFeatures">{sidebarFeatures}</div> : null}

      <div className="mapSplitListScroll" ref={scrollRef} onKeyDown={onRowsKeyDown}>
        {lensPrices === null && emptyState !== "zoom" ? <CheaperNowList venues={filteredVenues} signals={venueSignals} onSelectVenue={onSelectVenue} onPrefetchVenue={onPrefetchVenue} /> : null}
        {total === 0 ? (
          emptyState === "zoom" ? (onSelectPriceArea && areas.length > 0 ? <MapPriceAreas areas={areas} onSelect={onSelectPriceArea} /> : null) : emptyState === "awaiting" ? null : emptyState === "failed" ? (
            readFailed(VENUE_LIST_READ_FAILED.line)
          ) : pricesFailed && coverageNote ? (
            readFailed(coverageNote, onRetryPrices)
          ) : (
            <p className="mapSplitListEmpty">
              {ukBaseStatus === "unavailable"
                ? "Couldn't load more pubs. Move the map to try again."
                : drinkList && lensPrices !== null
                  ? lensStatus === "ready" ? `No ${lensNoun ? drinkNounInSentence(lensNoun) : "drink"} prices in view.` : (coverageNote ?? "Loading…")
                : euro.empty ?? "No places here. Move the map."}
            </p>
          )
        ) : (
          <Fragment key={generation}>
            {venueDataFailed ? readFailed(VENUE_LIST_READ_FAILED.partialLine) : null}
            <p className="sr-only">Use the up and down arrow keys to move between places.</p>
            {renderGroup("all", paged.orderedRows ?? [])}
            {renderGroup("venue", paged.orderedRows ? [] : paged.venues)}
            {renderGroup("cafe", paged.orderedRows ? [] : paged.cafes)}
            {renderGroup("base", paged.orderedRows ? [] : paged.basePubs)}
            {renderGroup("restaurant", paged.orderedRows ? [] : paged.restaurants)}
            {paged.more > 0 ? (
              <button
                type="button"
                className="mapSplitListMore"
                onClick={() => {
                  focusAfterMoreRef.current = paged.shown;
                  setLimit((current) => current + MAP_SPLIT_LIST_PAGE_SIZE);
                }}
              >
                Show {Math.min(MAP_SPLIT_LIST_PAGE_SIZE, paged.more)} more
              </button>
            ) : null}
          </Fragment>
        )}
      </div>
    </section>
  );
}
