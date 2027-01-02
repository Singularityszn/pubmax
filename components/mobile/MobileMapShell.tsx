"use client";

import { DealsChip } from "@/components/map/deals/MapDeals";
import { useMapBudget, useShowBudgetControl } from "@/components/map/twentyBuys/BudgetContext";
import { useEffect, useLayoutEffect, useRef, useSyncExternalStore } from "react";
import { useEuroLimit } from "@/components/map/usePintBudgetChoices";
import { ICON_SIZE } from "@/lib/iconScale";
import { ChevronDown, Ellipsis, LocateOff, SlidersHorizontal, X } from "lucide-react";

import DestinationMapChip from "@/components/map/DestinationMapChip";
import CitySwitcher from "@/components/map/CitySwitcher";
import { IconButton } from "@/components/ui/icon-button";
import { Sheet } from "@/components/ui/sheet";
import { buildFiltersChip, buildNearMeChip } from "@/lib/mapChromeTiers";
import { CHOOSE_AREA_OPENING_HEADING, MAP_SHEET_TITLES, type MapOverlay, type MapSheetKind } from "@/lib/mobileShell";
import { DEFAULT_CITY_ID, type CityId } from "@/lib/cities";
import { subscribeTwentyBuys, twentyBuysOn } from "@/lib/twentyBuys";
import { formatMoney, formatMoneyPence } from "@/lib/formatGbp";
import { budgetLabel } from "@/lib/drinkBudgetChoices";

import type { MapCompare } from "./MapCompareShelf";
import ExploreMapDock, { ExploreFilter, type ExplorePin } from "./ExploreMapDock";
import { MapChipRow } from "./MapChipRow";
import { canSuggestPints } from "@/lib/mapSearchPints";
import MapTopBar from "./MapTopBar";
import { MAP_DRINK_CHIPS, type MapDrinkChipId } from "@/lib/mapDrinkChips";
import { MobileWildNightPreviewGate } from "@/components/wild/WildNightPreviewGate";
import { useWildMode } from "@/lib/useWildMode";

import { MAP_CONTROLS_CHUNK_RELOAD_KEY, SEARCH_CHUNK_RELOAD_KEY } from "@/components/map/lazyPanel";
import { useLogIntentFallbackReady } from "@/components/map/pubmap/intentPanels";
import type { MapSearchSuggestProps } from "@/components/map/MapSearchSuggest";

import MobileMapSearch from "./MobileMapSearch";

const CONTEXTUAL_SHEETS: readonly MapSheetKind[] = [
  "filters",
  "drink",
  "budget",
  "tfl",
  "tonight",
  "layers",
  "pub-pal",
  "moment",
  "near-me",
  "area",
  "choose-area",
];

/**
 * Which sheet this shell should MOUNT, which is a narrower question than which
 * overlay is open. Above the phone breakpoint the portal is display:none, but a
 * mounted sheet still claims Escape on `window` and still captures and restores
 * focus, and CSS reaches neither - so a shell that does not own the lane mounts
 * nothing at all rather than mounting something invisible.
 */
function contextualSheetKind(
  overlay: MapOverlay,
  enabled: boolean,
  cityId: CityId,
): MapSheetKind | null {
  if (!enabled || (overlay === "tfl" && cityId !== "london")) return null;
  return CONTEXTUAL_SHEETS.includes(overlay as MapSheetKind)
    ? (overlay as MapSheetKind)
    : null;
}

/** The log picker's sheet waits for the picker's code, so it opens at the picker's height. */
function openableSheetKind(kind: MapSheetKind | null, pickerReady: boolean): MapSheetKind | null {
  return kind === "moment" && !pickerReady ? null : kind;
}

/**
 * The sheets that open at full height; every other kind opens at half. An
 * area opens at half, so the place the reader asked for stays in view (#3358).
 */
const FULL_HEIGHT_SHEETS: readonly MapSheetKind[] = [
  "moment",
  "drink",
  "budget",
  "layers",
  "near-me",
  "choose-area",
];

/** Which body belongs to which sheet kind. Pal is the fall-through. */
function sheetBodyFor(
  kind: MapSheetKind | null,
  bodies: Partial<Record<MapSheetKind, React.ReactNode>> & {
    "pub-pal": React.ReactNode;
  },
): React.ReactNode {
  if (!kind) return bodies["pub-pal"];
  return kind in bodies ? bodies[kind] : bodies["pub-pal"];
}

function contextualSheetPresentation(kind: MapSheetKind | null, chooseAreaOpening: boolean) {
  const openingHeading = kind === "choose-area" && chooseAreaOpening ? CHOOSE_AREA_OPENING_HEADING : null;
  return {
    title: openingHeading?.title ?? (kind ? MAP_SHEET_TITLES[kind] ?? "Map controls" : "Map controls"),
    kicker: openingHeading?.kicker,
    initialSnap: kind && FULL_HEIGHT_SHEETS.includes(kind) ? "full" as const : "half" as const,
  };
}

export default function MobileMapShell({
  cityId = DEFAULT_CITY_ID, cityLabel, limitedCoverage, overlay, onOverlayChange, backLabel,
  onBack, onHome, activeQuery, onClearQuery, onNearMe, nearMeStatus, nearMeError,
  onDismissNearMeError, nearbyCount, pin, onDismissPin, drinkFiltersActive,
  drinkLaneLabel, experienceFilterLabel, priceCap, zoneActive, savedOnlyActive = false,
  openNowActive, lastOrdersActive, beerGardenActive, outdoorSeatingActive, hiddenKinds, onOpenControls, mapNotice, rouletteControl,
  searchProps, searchContent, filtersContent, drinkContent, tflContent, tonightContent,
  layersContent, palContent, momentContent, nearMeContent, areaContent, chooseAreaContent,
  chooseAreaOpening = false, sheetsEnabled = true, drinkChip = null, pintsActive, onList, listOpen = false, budgetContent, budgetPence = null, compare,
}: {
  cityId?: CityId;
  cityLabel: string;
  /** Base-pub-only arrival: omit city-guide controls that cannot answer here. */
  limitedCoverage: boolean;
  overlay: MapOverlay;
  onOverlayChange: (overlay: MapOverlay) => void;
  /**
   * The way out, shared with every other surface in the product. Back returns
   * to the sheet that opened this one; Home leaves them all for the map. Back
   * is null when this sheet opened over the map, where the two are the same
   * journey (components/ui/surface-nav.tsx).
   */
  backLabel: string | null;
  onBack: () => void;
  onHome: () => void;
  /** #395 R1: the live map search query (restored or typed), trimmed. Empty = no filter. */
  activeQuery: string;
  /** Clears the query and unfilters the map. */
  onClearQuery: () => void;
  onNearMe: () => void;
  nearMeStatus: "idle" | "requesting" | "ready" | "error";
  /** Why Near me could not place the reader. Null while it can, or has not run. */
  nearMeError: string | null;
  /** Clears that message, so the map is never left holding a stale reason. */
  onDismissNearMeError: () => void;
  /** Null while no pub is counted and the sheet has not answered. */
  nearbyCount: number | null;
  pin?: ExplorePin;
  onDismissPin: () => void;
  drinkFiltersActive: boolean;
  drinkLaneLabel: string;
  /** The drink chip the map is under, if any (lib/mapDrinkChips.ts). */
  drinkChip?: MapDrinkChipId | null;
  pintsActive?: boolean;
  /** Opens the current map's venue list. */
  onList: () => void;
  listOpen?: boolean;
  /** The Price per drink sheet. Without one the drink on the map has no price limit. */
  budgetContent?: React.ReactNode;
  budgetPence?: number | null;
  /** The pubs in view the resting map compares. Null leaves the plain pub list door. */
  compare?: MapCompare | null;
  experienceFilterLabel?: "no-alcohol view" | "food view";
  /** #329 zone lens counts as a filters refinement (its mobile home is the filters sheet). */
  zoneActive?: boolean;
  /** Saved only on the Filters sheet — same field as the desktop ControlRail. */
  savedOnlyActive?: boolean;
  /** Open now filter counts as a filters refinement when on. */
  openNowActive?: boolean;
  /** Last orders filter counts as a filters refinement when on. */
  lastOrdersActive?: boolean;
  beerGardenActive?: boolean;
  outdoorSeatingActive?: boolean;
  hiddenKinds?: number;
  /** The pint price cap in pounds, or null with no cap. It counts as a filters refinement. */
  priceCap: number | null;
  onOpenControls: (tab: "prices" | "key") => void;
  mapNotice?: React.ReactNode;
  /** Pint Roulette control for the resting beer map. */
  rouletteControl?: React.ReactNode;
  searchProps?: MapSearchSuggestProps | null;
  /** Legacy injection seam retained for isolated shell tests and callers. */
  searchContent?: React.ReactNode;
  filtersContent: React.ReactNode;
  /** The drink-lane picker body. Its own sheet, never a Filters section. */
  drinkContent: React.ReactNode;
  tflContent: React.ReactNode;
  tonightContent: React.ReactNode;
  layersContent: React.ReactNode;
  palContent: React.ReactNode;
  momentContent: React.ReactNode;
  nearMeContent: React.ReactNode;
  /** The Area sheet body (cheapest pints here + go somewhere else). */
  areaContent: React.ReactNode;
  /** First-visit choose-area picker (London neighbourhoods + other cities). */
  chooseAreaContent: React.ReactNode;
  /** The arrival card opened choose-area as the opening flow's area step. */
  chooseAreaOpening?: boolean;
  /**
   * Whether this shell owns the sheet lane. The portal is display:none above
   * the phone breakpoint, but a MOUNTED sheet still claims Escape on `window`
   * and still captures and restores focus, and CSS cannot reach either. Every
   * overlay used to be settable from phone chrome alone, so it never showed;
   * `choose-area` is the first one a desktop control opens, and there the phone
   * sheet answered the same Escape as the desktop dialog and sent the surface
   * trail Home behind it. One Escape, one level (lib/useDismissOnEscape.ts).
   */
  sheetsEnabled?: boolean;
}) {
  const chromeRef = useRef<HTMLDivElement>(null);
  const restoredSearch = useRef(false);
  const wild = useWildMode();
  useLayoutEffect(() => {
    if (!sheetsEnabled || restoredSearch.current) return;
    restoredSearch.current = true;
    try {
      if (sessionStorage.getItem(SEARCH_CHUNK_RELOAD_KEY) === location.href) onOverlayChange("search");
      else if (sessionStorage.getItem(MAP_CONTROLS_CHUNK_RELOAD_KEY) === location.href) onOverlayChange("layers");
    } catch { /* The map still works without session storage. */ }
  }, [onOverlayChange, sheetsEnabled]);
  // The phone chrome publishes its bottom edge, as MapToolbar does on a
  // desktop, so a notice docks under the chip rows instead of over them.
  useEffect(() => {
    const chrome = chromeRef.current;
    if (!chrome || typeof ResizeObserver === "undefined") return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => {
      if (chrome.getClientRects().length === 0) root.style.removeProperty("--mobile-map-chrome-bottom");
      else root.style.setProperty("--mobile-map-chrome-bottom", `${Math.ceil(chrome.getBoundingClientRect().bottom)}px`);
    });
    observer.observe(chrome);
    return () => {
      observer.disconnect();
      root.style.removeProperty("--mobile-map-chrome-bottom");
    };
  }, []);
  useLayoutEffect(() => {
    const chrome = chromeRef.current;
    const shell = chrome?.closest<HTMLElement>(".appShell");
    if (!wild || !sheetsEnabled || !chrome || !shell) return;
    const property = "--wild-preview-map-chrome-h";
    const sync = () => {
      shell.style.setProperty(property, `${chrome.getBoundingClientRect().bottom - shell.getBoundingClientRect().top}px`);
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(chrome);
    return () => {
      observer.disconnect();
      shell.style.removeProperty(property);
    };
  }, [wild, sheetsEnabled, limitedCoverage]);

  // Tapping an open overlay's own control closes it the way Escape does: one
  // step back down the surface trail, because every deliberate exit calls
  // back() or home() (components/map/pubmap/useMapSurfaceNavigation.ts).
  // Setting "none" alone left the closed surface on the trail, so the next
  // sheet offered "Back to Search" and the browser's first Back did nothing.
  const set = (next: MapOverlay) => (overlay === next ? onBack() : onOverlayChange(next));
  const nearMe = buildNearMeChip(nearMeStatus, nearbyCount);
  const { euro, currency, maximum } = useEuroLimit(priceCap);
  const filtersChip = buildFiltersChip({
    drinkFiltersActive,
    experienceLabel: experienceFilterLabel,
    priceCapActive: maximum !== null,
    priceLabel: maximum === null ? "" : `≤${formatMoney(maximum, currency)}`,
    zoneActive,
    savedOnlyActive,
    openNowActive,
    lastOrdersActive,
    beerGardenActive,
    outdoorSeatingActive,
    hiddenKinds,
  });
  const filtersButton = limitedCoverage ? null : (
    <button type="button" className={activeQuery ? "exploreFilter" : "mapTopFilters"}
      aria-label={filtersChip.ariaLabel} aria-expanded={overlay === "filters"} onClick={() => set("filters")}>
      <SlidersHorizontal size={20} aria-hidden="true" />
      {filtersChip.refinements ? <span>{filtersChip.refinements}</span> : null}
    </button>
  );
  const requestedSheet = contextualSheetKind(overlay, sheetsEnabled, cityId);
  const pickerReady = useLogIntentFallbackReady(requestedSheet === "moment");
  const sheetKind = openableSheetKind(requestedSheet, pickerReady);
  const sheetContent = sheetBodyFor(sheetKind, {
    filters: filtersContent,
    drink: drinkContent,
    budget: budgetContent,
    tfl: tflContent,
    tonight: tonightContent,
    layers: layersContent,
    moment: momentContent,
    "near-me": nearMeContent,
    area: areaContent,
    "choose-area": limitedCoverage
      ? <CitySwitcher variant="list" cityId={cityId} outsideCurated onClose={onHome} leaveMap={searchProps?.leaveMap} />
      : chooseAreaContent,
    "pub-pal": palContent,
  });
  const sheetPresentation = contextualSheetPresentation(sheetKind, chooseAreaOpening);
  const budget = useMapBudget();
  const showBudget = useShowBudgetControl(budgetPence !== null);
  const twentyBuys = useSyncExternalStore(subscribeTwentyBuys, twentyBuysOn, () => false) && !experienceFilterLabel;
  const drinkLabel = experienceFilterLabel ? "Drinks" : MAP_DRINK_CHIPS.find((chip) => chip.id === drinkChip)?.label ?? drinkLaneLabel;

  return (
    <>
      <div ref={chromeRef} className="mobileMapChrome">
        {sheetsEnabled ? <MobileWildNightPreviewGate /> : null}
        {overlay === "search" ? (
          <div className="mobileMapSearchRow">
            <div className="exploreSearchTop">
              <IconButton variant="ghost" aria-label="Close search" onClick={onBack}><X size={20} /></IconButton>
            </div>
            {searchProps ? <MobileMapSearch {...searchProps} /> : searchContent}
          </div>
        ) : (
          <MapTopBar
            pints={canSuggestPints(searchProps ?? { cityId, includeLocalResults: !limitedCoverage })}
            query={activeQuery}
            searchOpen={false}
            onSearch={() => set("search")}
            onClear={activeQuery ? onClearQuery : undefined}
            filters={filtersButton}
          >
            <MapChipRow label="Map filters" endAction={limitedCoverage ? null : (
              <button type="button" className="exploreFilter" aria-label="More map controls" aria-expanded={overlay === "layers"}
                onClick={() => overlay === "layers" ? onBack() : onOpenControls("key")}>
                <Ellipsis size={20} aria-hidden="true" />
              </button>
            )}>
              {limitedCoverage ? null : (
                <ExploreFilter label={`More drinks. ${twentyBuys ? `${budget} buys. ` : ""}Drink shown on the map: ${drinkLabel}`}
                  expanded={overlay === "drink"} pressed={twentyBuys || (!pintsActive && !experienceFilterLabel)} onClick={() => set("drink")}>
                  {twentyBuys ? (
                    <span className="mobileMapCountDrink"><strong>{budget} buys</strong>{drinkLabel}</span>
                  ) : <span>{drinkLabel}</span>}
                  <ChevronDown size={16} aria-hidden="true" />
                </ExploreFilter>
              )}
              {budgetContent && showBudget && (!limitedCoverage || euro) ? (
                <ExploreFilter label={`Price per drink: ${budgetLabel(budgetPence, currency)}`}
                  expanded={overlay === "budget"} pressed={budgetPence !== null} onClick={() => set("budget")}>
                  <span className="mapBudgetFull">{budgetLabel(budgetPence, currency)}</span>
                  <span className="mapBudgetShort">{budgetPence === null ? "Any price" : `≤${formatMoneyPence(budgetPence, currency)}`}</span>
                  <ChevronDown size={16} aria-hidden="true" />
                </ExploreFilter>
              ) : null}
              <DealsChip mobile />
              {activeQuery ? filtersButton : null}
              <DestinationMapChip cityLabel={cityLabel} overlay={overlay} onOpen={set} />
            </MapChipRow>
          </MapTopBar>
        )}
      </div>
      <ExploreMapDock
        searchOpen={overlay === "search"}
        locate={nearMe}
        onLocate={onNearMe}
        listOpen={listOpen}
        onList={onList}
        compare={compare}
        pin={pin}
        onDismissPin={onDismissPin}
        rouletteControl={rouletteControl}
        notice={nearMeError ? (
            <div className="mobileMapNearMeAlert" role="alert">
              <LocateOff size={16} aria-hidden="true" />
              <p className="mobileMapNearMeAlertText">{nearMeError}</p>
              <button type="button" className="mobileMapNearMeAlertDismiss" aria-label="Close"
                onClick={onDismissNearMeError}>
                <X size={ICON_SIZE.control} aria-hidden="true" />
              </button>
              <button type="button" className="mobileMapNearMeAlertArea" onClick={() => {
                onDismissNearMeError();
                set("choose-area");
              }}>
                Pick an area
              </button>
            </div>
        ) : mapNotice}
      />
      <Sheet kind={sheetKind} {...sheetPresentation} onClose={onHome} backLabel={backLabel} onBack={onBack}>{sheetContent}</Sheet>
    </>
  );
}
