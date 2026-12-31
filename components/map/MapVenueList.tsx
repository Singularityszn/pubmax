"use client";

import { type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { ForkKnife, MapPin } from "lucide-react";

import { MapRecoveryRows } from "./MapRecovery";
import { useEuroLimit } from "./usePintBudgetChoices";
import MapPhoneVenueSheet from "@/components/map/MapPhoneVenueSheet";
import MapVenueThumbnail from "@/components/mobile/MapVenueThumbnail";
import { Chip } from "@/components/ui/chip";
import MapPriceAreas, { useMapPriceAreas } from "@/components/map/MapPriceAreas";
import CompactVenuePrice, { isStandaloneAmount } from "@/components/map/CompactVenuePrice";
import CheaperNowList, { CheaperNowMark } from "@/components/map/CheaperNowList";
import type { CheaperNowSignals } from "@/lib/cheaperNow";
import { basePubsWithinPintCap } from "@/lib/mapDrinkList";
import { mapPriceAreasStatus, type MapPriceArea } from "@/lib/mapPriceAreas";
import { formatLogNearbyDistance } from "@/lib/mapLogIntent";
import type {
  MapVenueListModel,
  MapVenueListSortMode,
  LondonRestaurantListModel,
  UkBasePubListModel,
} from "@/lib/mapVenueList";
import { onlyEuroPubs, pintOrderNote, SEE_PINT_PRICE, summarizeListGroups, VENUE_LIST_READ_FAILED } from "@/lib/mapVenueList";
import type { UkBasePub, UkBaseStreamStatus } from "@/lib/ukBasePubs";
import SurfaceNav from "@/components/ui/surface-nav";
import { Button } from "@/components/ui/button";
import { homeActionLabel } from "@/lib/surfaceStack";
import { pubListHeading } from "@/lib/mapDisplayName";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import type { MapSplitListMap } from "./MapSplitList";
import { useMapSplitListInspectionHold } from "./useMapSplitListInspectionHold";
import { useMapSplitListPointerHold } from "./useMapSplitListPointerHold";

import "./mapVenueList.css";

function venueLabel(row: MapVenueListModel["rows"][number], phone: boolean) {
  if (phone) return row.priceEvidence?.priceLabel ?? (row.priceLabel === SEE_PINT_PRICE ? SEE_PINT_PRICE : "No price yet");
  return <CompactVenuePrice priceLabel={row.priceLabel} anchor={row.anchor}
    band={row.priceBand ?? null} className="mapVenueListCompactPrice" />;
}

function RowName({ phone, name, venueId, restaurant }: { phone: boolean; name: string; venueId?: string; restaurant?: boolean }) {
  const Icon = restaurant ? ForkKnife : MapPin;
  return (
    <>
      {phone ? <MapVenueThumbnail venueId={venueId} name={name} /> : null}
      <span className="mapVenueListItemName">
        {phone ? null : <Icon size={14} aria-hidden="true" />}
        {name}
      </span>
    </>
  );
}

function RowMeta({ children, label, phone }: { children: ReactNode; label: ReactNode; phone: boolean }) {
  const amount = phone && typeof label === "string" && isStandaloneAmount(label);
  return (
    <>
      <span className="mapVenueListItemMeta">
        {children}
        {amount ? null : typeof label === "string" ? <span>{label}</span> : label}
      </span>
      {amount ? <span className="mapPhoneVenueAmount">{label}</span> : null}
    </>
  );
}

const EMPTY_RESTAURANT_MODEL: LondonRestaurantListModel = {
  rows: [],
  total: 0,
  shown: 0,
  truncated: false,
};
const EMPTY_UK_BASE_MODEL: UkBasePubListModel = {
  rows: [],
  total: 0,
  shown: 0,
  truncated: false,
};
const PAGE_SIZE = 40;

function venueListStatus({
  total,
  shown,
  truncated,
  ukBaseStatus,
  loaded,
  venueDataFailed,
  mapUnavailable,
  sortMode,
}: {
  total: number;
  shown: number;
  truncated: boolean;
  ukBaseStatus: UkBaseStreamStatus;
  loaded: boolean;
  venueDataFailed: boolean;
  mapUnavailable: boolean;
  sortMode: MapVenueListSortMode;
}) {
  const readFailed = venueDataFailed && total === 0;
  const awaitingRows =
    total === 0
    && !readFailed
    && ukBaseStatus !== "unavailable"
    && (ukBaseStatus === "loading" || !loaded);
  const zoomRequired = loaded && ukBaseStatus === "zoom_required";

  const status = mapUnavailable
    ? "Browse without the map"
    : readFailed
      ? VENUE_LIST_READ_FAILED.status
      : ukBaseStatus === "unavailable" && total === 0
      ? "Unlisted pubs unavailable"
      : awaitingRows
        ? "Counting them up…"
        : zoomRequired && total === 0
          ? "Zoom in to list pubs"
          : total === 0
            ? "Nothing matches"
            : truncated
              ? `${sortMode === "cheapest" ? "Cheapest" : "Nearest"} ${shown} of ${total}`
              : `${total} venue${total === 1 ? "" : "s"}`;
  const emptyMessage = awaitingRows
    ? null
    : readFailed
      ? VENUE_LIST_READ_FAILED.line
      : ukBaseStatus === "unavailable"
      ? "Unlisted pubs could not load. Try the map again."
      : zoomRequired
        ? "Zoom in on the map to load pubs in this view."
        : loaded
          ? "No places in view. Move the map to look somewhere else."
          : "Counting them up…";

  return { status, emptyMessage };
}

// Accessibility contract (WCAG 2.1.1): keyboard/screen-reader parallel to
// canvas pins. A DOM list of the filtered venues projected inside the current
// viewport, nearest-first to its centre by default, with an optional cheapest
// sort for priced pubs. Each row is a real <button> that drives the SAME select
// handler a pin tap does, so an AT user can enumerate and open any listed venue
// without touching the WebGL layer.
// The way IN is the Layers control ("List view" inside the popover), not a
// toggle floating over the pins: the map surface is search plus one toast (see
// lib/mapSurfaceChrome.ts). Do not rebuild the floating toggle.
// It's also a useful feature for everyone: list view is not a
// shim.
export default function MapVenueList({
  model: inputModel,
  phone = false,
  detailOpen = false,
  map = null,
  viewLanding = false,
  ukBaseModel,
  restaurantModel = EMPTY_RESTAURANT_MODEL,
  ukBaseStatus = "ready",
  cityName,
  open,
  onOpenChange,
  loaded,
  venueDataFailed = false,
  onRetryVenueData,
  onRetryPrices,
  mapUnavailable = false,
  onSelectVenue,
  onSelectUkBasePub,
  onPrefetchVenue,
  onSelectPriceArea,
  sortMode = "nearest",
  onSortModeChange,
  filterState,
  backLabel = null,
  onBack,
  onHome,
  homeTitle = "the map",
  cityVenues = [],
  priceFalls = null,
  budgetControl = null,
  fromReader = false,
}: {
  model: MapVenueListModel;
  phone?: boolean;
  detailOpen?: boolean;
  map?: MapSplitListMap | null;
  viewLanding?: boolean;
  ukBaseModel: UkBasePubListModel;
  /** London restaurant pins in view (lib/londonRestaurants.ts). */
  restaurantModel?: LondonRestaurantListModel;
  ukBaseStatus?: UkBaseStreamStatus;
  cityName: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  loaded: boolean;
  /** The owner's venue index read refused, so the curated pubs are missing, not absent. */
  venueDataFailed?: boolean;
  /** Asks the owner to read the venue index again. */
  onRetryVenueData?: () => void;
  /** Set only after the drink's price read failed: reads those prices again. */
  onRetryPrices?: () => void;
  mapUnavailable?: boolean;
  onSelectVenue: (id: string) => void;
  onSelectUkBasePub: (pub: UkBasePub) => void;
  onPrefetchVenue: (id: string) => void;
  /** Zooms the map to an area. Without it a zoomed-out list gives zoom guidance alone. */
  onSelectPriceArea?: (area: MapPriceArea) => void;
  /** How the listed pubs are ordered. Default stays nearest. */
  sortMode?: MapVenueListSortMode;
  onSortModeChange?: (mode: MapVenueListSortMode) => void;
  filterState?: object;
  /** The way out, shared with every other surface. See MobileSharedSheet. */
  backLabel?: string | null;
  onBack?: () => void;
  onHome?: () => void;
  homeTitle?: string;
  /** Every pub in the city through the map filters, for the "Cheaper now" list. */
  cityVenues?: readonly { id: string; name: string }[];
  priceFalls?: CheaperNowSignals | null;
  /** The way to change the price limit from the phone list. */
  budgetControl?: ReactNode;
  /** True when the phone list measures from the reader, not the middle of the map. */
  fromReader?: boolean;
}) {
  const panelId = useId();
  const [pageState, setPageState] = useState<{ sort: MapVenueListSortMode; page: number }>({ sort: sortMode, page: 0 });
  if (pageState.sort !== sortMode) setPageState({ sort: sortMode, page: 0 });
  const page = pageState.sort === sortMode ? pageState.page : 0;
  // Restoring a route adds a placeholder with the national pub's exact ID.
  // Keep the base row, which owns its local price and opens the correct sheet.
  const model = useMemo(() => {
    if (!open || !ukBaseModel.rows.length || inputModel.drinkList || inputModel.nonPintLens) return inputModel;
    const baseIds = new Set(ukBaseModel.rows.map(({ id }) => id));
    const rows = inputModel.rows.filter(({ id }) => !baseIds.has(id));
    const hidden = inputModel.rows.length - rows.length;
    return hidden ? { ...inputModel, rows, total: inputModel.total - hidden, shown: rows.length } : inputModel;
  }, [inputModel, open, ukBaseModel.rows]);
  const visibleUkBaseModel = useMemo(() => {
    const cap = model.pintCapPence ?? null;
    if ((model.drinkList && cap === null) || model.nonPintLens) return EMPTY_UK_BASE_MODEL;
    const priced = cap === null ? ukBaseModel.rows : basePubsWithinPintCap(ukBaseModel.rows, cap);
    // A curated pin can arrive one frame before its linked base pin retires.
    const listed = new Set(phone && open ? model.rows.map((row) => row.id) : []);
    const rows = listed.size ? priced.filter(({ pub }) => !listed.has(pub.curatedVenueId)) : priced;
    const hidden = ukBaseModel.rows.length - rows.length;
    if (!hidden) return ukBaseModel;
    return { ...ukBaseModel, rows, total: ukBaseModel.total - hidden, shown: rows.length };
  }, [model.drinkList, model.nonPintLens, model.pintCapPence, model.rows, open, phone, ukBaseModel]);
  const visibleRestaurantModel = model.drinkList ? EMPTY_RESTAURANT_MODEL : restaurantModel;
  const latestBaseRows = useMemo(() => new Map(ukBaseModel.rows.map((row) => [row.id, row])), [ukBaseModel.rows]);
  const pintCapped = model.pintCapPence != null;
  const cheapestFirst = model.drinkSort ? model.drinkSort === "cheapest" : pintCapped || sortMode === "cheapest";
  const onePintList = pintCapped || model.uncappedPints === true;
  const liveOrderedRows = useMemo(() => {
    if (!onePintList) return null;
    const euro = onlyEuroPubs(visibleUkBaseModel.rows, model.rows.length);
    const entries = [
      ...model.rows.map((row) => ({ kind: "venue" as const, row, rank: row.rankGbp ?? null })),
      ...visibleUkBaseModel.rows.map((row) => ({ kind: "base" as const, row, rank: (euro ? row.rankEur : row.rankGbp) ?? null })),
      ...visibleRestaurantModel.rows.map((row) => ({ kind: "restaurant" as const, row, rank: null })),
    ];
    return entries.sort((a, b) => {
      if (cheapestFirst) {
        if (a.rank !== null && b.rank !== null) return a.rank - b.rank || a.row.name.localeCompare(b.row.name) || a.row.id.localeCompare(b.row.id);
        if (a.rank !== null) return -1;
        if (b.rank !== null) return 1;
      }
      return (a.row.distanceKm ?? Infinity) - (b.row.distanceKm ?? Infinity) || a.row.name.localeCompare(b.row.name) || a.row.id.localeCompare(b.row.id);
    });
  }, [cheapestFirst, model.rows, onePintList, visibleRestaurantModel.rows, visibleUkBaseModel.rows]);
  const liveRowCount = model.rows.length + visibleUkBaseModel.rows.length + visibleRestaurantModel.rows.length;
  const [pointerOnRows, setPointerOnRows] = useState(false);
  const [pressedRow, setPressedRow] = useState<{ target: EventTarget; touch: boolean } | null>(null);
  const [keyboardInRows, setKeyboardInRows] = useState(false);
  if (!open && (pointerOnRows || pressedRow || keyboardInRows)) {
    setPointerOnRows(false);
    setPressedRow(null);
    setKeyboardInRows(false);
  }
  useEffect(() => {
    if (!pressedRow) return;
    const releasePress = () => setPressedRow(null);
    // A touch ends on the element it began on, even after that element leaves the page.
    const source = pressedRow.touch ? pressedRow.target : window;
    const endEvents = pressedRow.touch ? ["touchend", "touchcancel"] : ["pointerup", "pointercancel"];
    for (const event of endEvents) source.addEventListener(event, releasePress);
    return () => {
      for (const event of endEvents) source.removeEventListener(event, releasePress);
    };
  }, [pressedRow]);
  const automaticFocus = useRef(false);
  const groupsRef = useRef<HTMLDivElement>(null);
  const euro = useEuroLimit();
  const holdKey = useMemo(() => ({ sortMode, page, filterState, open, uncapped: model.uncappedPints, pintCap: model.pintCapPence, euro: euro.limit }), [sortMode, page, filterState, open, model.uncappedPints, model.pintCapPence, euro.limit]);
  const currentView = useMemo(() => ({ groups: { total: liveRowCount, rows: liveOrderedRows } }), [liveRowCount, liveOrderedRows]);
  const { displayed: pointerView, release: releaseRows } = useMapSplitListPointerHold({
    current: currentView, pointerInside: pointerOnRows || pressedRow !== null || keyboardInRows,
    loaded: loaded && open && onePintList, releaseKey: holdKey,
  });
  const { displayed, release: releaseInspection } = useMapSplitListInspectionHold({
    current: pointerView,
    detailOpen: open && !phone && detailOpen && !!map && onePintList,
    map,
    releaseKey: holdKey,
    scrollRef: groupsRef,
    viewSettled: !viewLanding && !keyboardInRows && pointerView === currentView,
  });
  const orderedRows = displayed.groups.rows;
  const rowCount = orderedRows?.length ?? liveRowCount;
  const pageCount = Math.max(1, Math.ceil(rowCount / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const start = currentPage * PAGE_SIZE;
  const rows = model.rows.slice(start, start + PAGE_SIZE);
  const baseStart = Math.max(0, start - model.rows.length);
  const baseEnd = Math.max(0, start + PAGE_SIZE - model.rows.length);
  const baseRows = visibleUkBaseModel.rows.slice(baseStart, baseEnd);
  const baseHeading = baseRows.some((row) => row.pub.kind === "club") ? "Other venues" : "Other pubs and bars";
  const restaurantStart = Math.max(0, start - model.rows.length - visibleUkBaseModel.rows.length);
  const restaurantEnd = Math.max(0, start + PAGE_SIZE - model.rows.length - visibleUkBaseModel.rows.length);
  const restaurantRows = visibleRestaurantModel.rows.slice(restaurantStart, restaurantEnd);
  const { total: groupedTotal, shown: groupedShown, truncated: groupedTruncated, firstRowId: groupedFirstRowId } = summarizeListGroups([
    model,
    visibleUkBaseModel,
    visibleRestaurantModel,
  ]);
  const total = orderedRows ? rowCount : groupedTotal;
  const shown = orderedRows ? rowCount : groupedShown;
  const truncated = orderedRows ? false : groupedTruncated;
  const firstRowId = orderedRows?.[0]?.row.id ?? groupedFirstRowId;
  const zoomRequired = loaded && total === 0 && ukBaseStatus === "zoom_required" && !venueDataFailed && !mapUnavailable;
  const areas = useMapPriceAreas(map, open && zoomRequired && onSelectPriceArea !== undefined);
  const firstVenueRef = useRef<HTMLButtonElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const venueFocusAssignedRef = useRef(false);

  // The list opens from Layers, so the way back is this panel's own SurfaceNav
  // and it does not join the surface trail. Escape leaves it too, because
  // opening the list moves focus INTO the list and a keyboard reader had no way
  // out but to tab to the close glyph.
  // A venue opened from the list keeps the list open under the desktop drawer,
  // and the drawer's trap makes it inert there: the drawer owns that Escape.
  const listRef = useRef<HTMLElement>(null);
  const returnToLayers = useCallback(() => {
    requestAnimationFrame(() => {
      const active = document.activeElement;
      // Focus left on a closing, inert surface is already lost.
      if (active && active !== document.body && !active.closest("[inert]")) return;
      const trigger = document.querySelector<HTMLButtonElement>(".mapLayersControl > .mapLayersFab");
      if (trigger && trigger.getClientRects().length && getComputedStyle(trigger).visibility === "visible") trigger.focus();
    });
  }, []);
  const closeList = useCallback(() => onOpenChange(false), [onOpenChange]);
  useDismissOnEscape(open && !phone, closeList, listRef);
  // Every way the list closes can take focus with it: its own close, Escape,
  // and a pub drawer above it that goes straight home.
  const wasOpenRef = useRef(open);
  useEffect(() => {
    const closed = wasOpenRef.current && !open;
    wasOpenRef.current = open;
    if (closed && !phone) returnToLayers();
  }, [open, phone, returnToLayers]);

  // A changing list can redraw or drop the focused row. Focus goes back to that row, else the nearest one.
  const focusedRowRef = useRef<{ id: string; index: number; groups: HTMLElement } | null>(null);
  useLayoutEffect(() => {
    const focused = focusedRowRef.current;
    if (!focused || (document.activeElement && document.activeElement !== document.body)) return;
    focusedRowRef.current = null;
    if (!open) return;
    const drawn = Array.from(focused.groups.querySelectorAll<HTMLButtonElement>(".mapVenueListItem"));
    const next = drawn.find((row) => row.dataset.venueId === focused.id) ?? drawn[Math.min(focused.index, drawn.length - 1)];
    if (!next) {
      if (!phone) returnToLayers();
      return;
    }
    automaticFocus.current = true;
    next.focus();
    automaticFocus.current = false;
  });

  useEffect(() => {
    if (phone) return;
    if (!open) {
      venueFocusAssignedRef.current = false;
      return;
    }
    const frame = requestAnimationFrame(() => {
      if (venueFocusAssignedRef.current) return;
      if (firstVenueRef.current) {
        automaticFocus.current = true;
        firstVenueRef.current.focus();
        automaticFocus.current = false;
        venueFocusAssignedRef.current = true;
      } else {
        closeButtonRef.current?.focus();
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [firstRowId, open, phone]);

  // Closed, this component owns nothing on screen: the way IN is Layers, so a
  // named landmark region holding no content would only pad every screen
  // reader's landmark list on both viewports.
  if (!open && !phone) return null;

  const { status: venueStatus, emptyMessage: defaultEmptyMessage } = venueListStatus({
    total,
    shown,
    truncated,
    ukBaseStatus,
    loaded,
    venueDataFailed,
    mapUnavailable,
    sortMode,
  });
  const notice = cheapestFirst && loaded && !viewLanding && !venueDataFailed && ukBaseStatus === "ready"
    ? pintOrderNote(orderedRows, ({ rank, row }) => rank !== null || isStandaloneAmount(row.priceLabel),
      (entry) => entry.kind === "base" && entry.row.pub.currency === "EUR") : null;
  const status = areas.length > 0 ? mapPriceAreasStatus(areas.length) : notice ?? venueStatus;
  const emptyMessage =
    venueDataFailed && onRetryVenueData && total === 0
      ? VENUE_LIST_READ_FAILED.line
      // The UK layer's pubs count here, so nothing is settled while they load.
      : zoomRequired || (pintCapped && ukBaseStatus !== "ready") ? defaultEmptyMessage
      : euro.empty ?? model.emptyMessage ?? defaultEmptyMessage;

  const pricesFailed = total === 0 && model.drinkList && onRetryPrices !== undefined && !(venueDataFailed && onRetryVenueData);

  const resetList = (keepPointer = false) => {
    releaseRows();
    releaseInspection();
    if (!keepPointer) setPointerOnRows(false);
    setPressedRow(null);
    setKeyboardInRows(false);
    const scroll = phone ? groupsRef.current?.closest<HTMLElement>(".mobileSharedSheetBody") : groupsRef.current;
    if (scroll) scroll.scrollTop = 0;
  };

  const content = <>
          {mapUnavailable ? (
            <>
              {open ? <MapRecoveryRows /> : null}
              <p className="mapVenueListEmpty">
                You can still browse every pub in the directory. <Button variant="secondary" asChild><Link href="/pubs">Browse all pubs</Link></Button>
              </p>
            </>
          ) : <>
          {model.drinkList || model.nonPintLens || zoomRequired ? null : (
            <CheaperNowList venues={cityVenues} signals={priceFalls} onSelectVenue={onSelectVenue} onPrefetchVenue={onPrefetchVenue} />
          )}
          {onSortModeChange && (total > 0 || ((model.drinkList || euro.limit != null) && budgetControl)) && (!model.drinkList || model.drinkSort) ? (
            <div className="mapVenueListSort" role="group" aria-label="Sort venues on the map">
              <Chip
                aria-pressed={sortMode === "nearest"}
                onClick={() => { if (sortMode !== "nearest") resetList(); onSortModeChange("nearest"); }}
              >
                {phone ? "Closest" : "Nearest"}
              </Chip>
              <Chip
                aria-pressed={sortMode === "cheapest"}
                onClick={() => { if (sortMode !== "cheapest") resetList(); onSortModeChange("cheapest"); }}
              >
                {phone ? "Lowest price" : "Cheapest"}
              </Chip>
              {budgetControl}
            </div>
          ) : null}

          {model.coverageNote && !pricesFailed ? (
            <p className="mapVenueListCoverage" role="status">
              {model.coverageNote}
            </p>
          ) : null}
          {ukBaseStatus === "unavailable" && total > 0 ? (
            <p className="mapVenueListCoverage" role="status">
              Some unlisted pubs could not load.
            </p>
          ) : null}

          {venueDataFailed && onRetryVenueData && (total > 0 || emptyMessage !== null) ? (
            <div className="mapVenueListEmpty mapVenueListFailed">
              <p>{total > 0 ? VENUE_LIST_READ_FAILED.partialLine : emptyMessage}</p>
              <Button type="button" variant="secondary" onClick={onRetryVenueData}>Retry</Button>
            </div>
          ) : null}
          {pricesFailed && emptyMessage !== null ? (
            <div className="mapVenueListEmpty mapVenueListFailed">
              <p>{emptyMessage}</p>
              <Button type="button" variant="secondary" onClick={onRetryPrices}>Retry</Button>
            </div>
          ) : null}
          {areas.length > 0 ? (
            <MapPriceAreas areas={areas} onSelect={(area) => { closeList(); onSelectPriceArea?.(area); }} />
          ) : total === 0 ? (
            emptyMessage === null || pricesFailed || (venueDataFailed && onRetryVenueData) ? null : <p className="mapVenueListEmpty">
              {emptyMessage}
            </p>
          ) : (
            <div className="mapVenueListGroups" ref={groupsRef}
              onFocusCapture={(event) => {
                const row = (event.target as HTMLElement).closest<HTMLButtonElement>(".mapVenueListItem");
                // Drawer focus restoration prevents page scrolling. Reveal the
                // chosen row inside the list when the pub order has changed.
                if (!phone && row?.matches(":focus-visible")) row.scrollIntoView?.({ block: "nearest" });
                const groups = event.currentTarget;
                const drawn = Array.from(groups.querySelectorAll(".mapVenueListItem"));
                focusedRowRef.current = row?.dataset.venueId ? { id: row.dataset.venueId, index: drawn.indexOf(row), groups } : null;
              }}
              onBlurCapture={(event) => {
                const left = event.target as HTMLElement;
                const moved = event.relatedTarget !== null;
                // Chrome blurs a row as the list removes it. Only a row still drawn gave up focus.
                queueMicrotask(() => {
                  if (focusedRowRef.current?.id === left.dataset.venueId && (moved || left.isConnected)) focusedRowRef.current = null;
                });
              }}
              onPointerEnter={(event) => { if (event.pointerType !== "touch") setPointerOnRows(true); }}
              onPointerLeave={() => setPointerOnRows(false)}>
              {orderedRows ? (
                <section className="mapVenueListGroup" aria-label="Places">
                  {phone ? null : <h3 className="mapVenueListGroupTitle">Places</h3>}
                  <ul className="mapVenueListItems" aria-label="Places"
                    onPointerDownCapture={(event) => setPressedRow({ target: event.target, touch: event.pointerType === "touch" })}
                    onFocusCapture={(event) => { if (!automaticFocus.current && !pressedRow && event.target.matches(":focus-visible")) setKeyboardInRows(true); }}
                    onBlurCapture={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setKeyboardInRows(false); }}>
                    {orderedRows.slice(start, start + PAGE_SIZE).map((entry) => {
                      const row = entry.row;
                      const latestBase = entry.kind === "base" ? latestBaseRows.get(row.id) : undefined;
                      const estimateLabel = entry.kind === "base" && entry.row.rankGbp == null && latestBase?.rankGbp == null && (entry.row.pub.mapEstimateLabel || latestBase?.pub.mapEstimateLabel)
                        ? latestBase?.priceLabel : undefined;
                      return (
                        <li key={row.id}>
                          <button ref={row.id === firstRowId ? firstVenueRef : undefined} id={`map-venue-list-item-${row.id}`} type="button" className="mapVenueListItem" data-venue-id={row.id}
                            onClick={() => entry.kind === "base" ? onSelectUkBasePub(entry.row.pub) : onSelectVenue(row.id)}
                            onPointerEnter={() => { if (entry.kind === "venue") onPrefetchVenue(row.id); }}
                            onFocus={() => { if (entry.kind === "venue") onPrefetchVenue(row.id); }}>
                            <RowName phone={phone} name={row.name} restaurant={entry.kind === "restaurant"}
                              venueId={entry.kind === "venue" ? entry.row.id : undefined} />
                            <RowMeta phone={phone} label={entry.kind === "venue"
                              ? venueLabel(entry.row, phone)
                              : estimateLabel ?? row.priceLabel}>
                              {entry.kind === "venue" ? <span>{entry.row.typeLabel}</span> : null}
                              {typeof row.distanceKm === "number" ? <span className="mapVenueListItemDist">{formatLogNearbyDistance(row.distanceKm)}</span> : null}
                              {entry.kind === "venue" ? <CheaperNowMark signals={priceFalls} venueId={row.id} /> : null}
                            </RowMeta>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ) : <>
              {[
                { title: "Pints within your cap", rows: rows.filter((row) => row.capQualification === "match") },
                { title: "Cap not verified · no comparable pint price", rows: rows.filter((row) => row.capQualification === "unknown") },
                { title: "Outside your pint cap", rows: rows.filter((row) => row.capQualification === "over") },
                { title: "Other drinks and food · pint cap does not apply", rows: rows.filter((row) => row.capQualification === "not-pint") },
                { title: "Listed pubs and venues", rows: rows.filter((row) => !row.capQualification || row.capQualification === "off") },
              ].filter((group) => group.rows.length > 0).map((group) => (
                <section key={group.title} className="mapVenueListGroup" aria-label={group.title}>
                  <h3 className="mapVenueListGroupTitle">{group.title}</h3>
                  <ul className="mapVenueListItems" aria-label={group.title}>
                    {group.rows.map((row) => (
                      <li key={row.id}>
                        <button
                          ref={row.id === firstRowId ? firstVenueRef : undefined}
                          id={`map-venue-list-item-${row.id}`}
                          type="button"
                          className="mapVenueListItem"
                          data-venue-id={row.id}
                          onClick={() => {
                            onSelectVenue(row.id);
                          }}
                          onPointerEnter={() => onPrefetchVenue(row.id)}
                          onFocus={() => onPrefetchVenue(row.id)}
                        >
                          <RowName phone={phone} name={row.name} venueId={row.id} />
                          <RowMeta phone={phone} label={venueLabel(row, phone)}>
                            <span>{row.typeLabel}</span>
                            {typeof row.distanceKm === "number" ? (
                              <span className="mapVenueListItemDist">{formatLogNearbyDistance(row.distanceKm)}</span>
                            ) : null}
                            <CheaperNowMark signals={priceFalls} venueId={row.id} />
                          </RowMeta>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ))}
              {baseRows.length > 0 ? (
                <section className="mapVenueListGroup mapVenueListGroup--unverified" aria-label={baseHeading}>
                  <h3 className="mapVenueListGroupTitle">{baseHeading}</h3>
                  <ul className="mapVenueListItems" aria-label={baseHeading}>
                    {baseRows.map((row) => (
                      <li key={row.id}>
                        <button
                          ref={row.id === firstRowId ? firstVenueRef : undefined}
                          id={`map-venue-list-item-${row.id}`}
                          type="button"
                          className="mapVenueListItem"
                          data-venue-id={row.id}
                          onClick={() => {
                            onSelectUkBasePub(row.pub);
                          }}
                        >
                          <RowName phone={phone} name={row.name} />
                          <RowMeta phone={phone} label={row.priceLabel}>
                            {typeof row.distanceKm === "number" ? (
                              <span className="mapVenueListItemDist">{formatLogNearbyDistance(row.distanceKm)}</span>
                            ) : null}
                          </RowMeta>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
              {restaurantRows.length > 0 ? (
                <section className="mapVenueListGroup mapVenueListGroup--unverified" aria-label="Restaurants with no listed price">
                  <h3 className="mapVenueListGroupTitle">Restaurants · no listed price</h3>
                  <ul className="mapVenueListItems" aria-label="Restaurants with no listed price">
                    {restaurantRows.map((row) => (
                      <li key={row.id}>
                        <button
                          ref={row.id === firstRowId ? firstVenueRef : undefined}
                          id={`map-venue-list-item-${row.id}`}
                          type="button"
                          className="mapVenueListItem"
                          data-venue-id={row.id}
                          onClick={() => {
                            onSelectVenue(row.id);
                          }}
                        >
                          <RowName phone={phone} name={row.name} restaurant />
                          <RowMeta phone={phone} label={row.priceLabel}>
                            {typeof row.distanceKm === "number" ? (
                              <span className="mapVenueListItemDist">{formatLogNearbyDistance(row.distanceKm)}</span>
                            ) : null}
                          </RowMeta>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ) : null}
              </>}
              {pageCount > 1 ? (
                <nav className="mapVenueListPages" aria-label="Venue list pages">
                  <Button type="button" variant="secondary" disabled={currentPage === 0} onClick={() => { resetList(true); setPageState({ sort: sortMode, page: currentPage - 1 }); }}>Previous page</Button>
                  <span aria-live="polite">Page {currentPage + 1} of {pageCount}</span>
                  <Button type="button" variant="secondary" disabled={currentPage === pageCount - 1} onClick={() => { resetList(true); setPageState({ sort: sortMode, page: currentPage + 1 }); }}>Next page</Button>
                </nav>
              ) : null}
            </div>
          )}
          </>}
  </>;
  if (phone) return (
    <MapPhoneVenueSheet placeName={mapUnavailable ? null : cityName} open={open} status={status} fromReader={fromReader} distances={!mapUnavailable && !zoomRequired} onClose={closeList} backLabel={backLabel} onBack={onBack} onHome={onHome} homeTitle={homeTitle}>
      {content}
    </MapPhoneVenueSheet>
  );
  return (
    <section ref={listRef} className="mapVenueList mapVenueList--open" aria-label={`${cityName} venue list`}>
        <div className="mapVenueListPanel" id={panelId} role="group" aria-label={`${cityName} venues on the map`}>
          <header className="mapVenueListHead">
            <div className="mapVenueListHeadMeta">
              <h2 className="mapVenueListTitle">{mapUnavailable ? "Map unavailable" : pubListHeading(cityName)}</h2>
              <span className="mapVenueListCount" role="status" aria-live="polite">
                {status}
              </span>
            </div>
            <SurfaceNav
              backLabel={backLabel}
              onBack={onBack}
              homeLabel={backLabel ? homeActionLabel(homeTitle) : "Close venue list"}
              onHome={onHome ?? closeList}
              closeRef={closeButtonRef}
            />
          </header>

          {content}
        </div>
    </section>
  );
}
