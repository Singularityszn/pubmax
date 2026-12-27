"use client";

import { useMapBudget } from "@/components/map/twentyBuys/BudgetContext";
import { GlassWater, Route } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import ContinuePlan from "@/components/map/ContinuePlan";
import CitySwitcher from "@/components/map/CitySwitcher";
import type { MapDrinkCoverage } from "@/components/map/DrinkCoverage";
import DrinkLanePicker, { preloadDrinkLaneTapHandles } from "@/components/map/DrinkLanePicker";
import SpoonsValueLensControl from "@/components/map/SpoonsValueLensControl";
import DrinkShapeChips from "@/components/map/DrinkShapeChips";
import VenueFeatureFilters, { activeVenueFeatureCount } from "@/components/map/VenueFeatureFilters";
import MapVenueKindFilter from "@/components/map/MapVenueKindFilter";
import FavoritePintPicker from "@/components/map/FavoritePintPicker";
import PersonaLensPicker from "@/components/map/PersonaLensPicker";
import PalHopGate from "@/components/wild/PalHopGate";
import type { CityId } from "@/lib/cities";
import { DEFAULT_CITY_ID } from "@/lib/cities";
import { mapFiltersNarrow } from "@/lib/filterMapVenues";
import { namesBasePlace } from "@/lib/mapSearchNameMatch";
import type { UkBaseStreamStatus } from "@/lib/ukBasePubs";
import { FINE_POINTER_QUERY } from "@/lib/useFinePointer";
import {
  activeDrinkLane,
  activeMapDrinkPick,
  DEFAULT_DRINK_LANE,
  mapDrinkPickOption,
  type MapDrinkPick,
} from "@/lib/drinkLanes";
import type { SpoonsValueLensState } from "@/lib/spoonsValue";
import type { DrinkCategory } from "@/lib/drinks";
import type { PersonaDrink } from "@/lib/personaDrinks";
import type { Filters } from "@/lib/venues";
import type { VenueKindVisibility } from "@/lib/venueKindFilters";
import type {
  CategoryPriceIndexStatus,
  MapExperienceLens,
} from "@/lib/mapExperienceLens";
import { useMapCanvasTrapExemption } from "@/components/map/useMapCanvasTrapExemption";
import { FOCUS_TRAP_EXEMPT_ATTRIBUTE } from "@/lib/useFocusTrap";
import { useDismissOnEscape } from "@/lib/useDismissOnEscape";
import { useSpringValue } from "@/lib/useSpringValue";
import type { ZonePintIndex } from "@/lib/zones";
import { lazyPanel, SEARCH_CHUNK_RELOAD_KEY } from "@/components/map/lazyPanel";
import { useMapSearchInput } from "@/components/map/useMapSearchKeyboard";
import type { MapSearchSuggestProps } from "@/components/map/MapSearchSuggest";
import { PLAN_HEADING } from "@/lib/planCopy";
import { subscribeTwentyBuys, twentyBuysOn } from "@/lib/twentyBuys";

const MapSearchSuggest = lazyPanel(
  () => import("@/components/map/MapSearchSuggest"),
  "Search did not open. Check your signal.",
  null, SEARCH_CHUNK_RELOAD_KEY,
);

function ToolbarSearch(props: MapSearchSuggestProps) {
  const input = useMapSearchInput(props.query, props.onQueryChange);
  return <MapSearchSuggest {...props} {...input} placeholder="Search" />;
}

function toolbarLaneTarget(detailOpen: boolean, leftOpen: boolean, width: number, hasSplitList: boolean): number {
  if (detailOpen) return hasSplitList ? 0 : -width / 2;
  return leftOpen ? width / 2 : 0;
}

/**
 * The map's drink, named on a control of its own.
 *
 * A closed panel may not hide which prices the pins are showing, so the button
 * carries the lane the same way the "Show me" control carries the view.
 */
function drawerLaneAttribute(active: boolean, surfaces: number): "" | undefined {
  return active && surfaces !== 0 ? "" : undefined;
}

function warmDrinkTaps(): void {
  // Only a pointer that can hover is ever shown the taps.
  if (typeof window.matchMedia !== "function" || !window.matchMedia(FINE_POINTER_QUERY).matches) return;
  preloadDrinkLaneTapHandles().catch(() => {});
}

function DrinkLaneButton({
  laneLabel,
  laneSelected,
  open,
  onToggle,
}: {
  laneLabel: string;
  laneSelected: boolean;
  open: boolean;
  onToggle: () => void;
}) {
  // The £20 lens is remembered for the session and its switch lives inside
  // the closed drink panel, so the button that stays on screen names it.
  const budget = useMapBudget();
  const twentyBuys = useSyncExternalStore(subscribeTwentyBuys, twentyBuysOn, () => false);
  return (
    <button
      type="button"
      className={
        open || laneSelected || twentyBuys
          ? "mapToolbarDrinkLaneBtn isActive"
          : "mapToolbarDrinkLaneBtn"
      }
      aria-pressed={open}
      aria-expanded={open}
      onClick={onToggle}
      // Hover or focus is the intent to open: fetch the desktop tap handles
      // then, so the panel never opens on the chips it is about to replace.
      onPointerEnter={warmDrinkTaps}
      onFocus={warmDrinkTaps}
    >
      <GlassWater size={16} aria-hidden="true" />
      <span>{`Drink: ${laneLabel}${twentyBuys ? ` · ${budget} buys` : ""}`}</span>
    </button>
  );
}

/**
 * The pint-brand refinement, where this viewport keeps it. Brand belongs to the
 * pint lane alone, so the slot renders nothing under any other drink rather
 * than offering a beer list beside a cocktail map.
 */
function PintBrandSlot({
  show,
  favoritePint,
  onFavoritePintChange,
  drinkBrand,
  onDrinkBrandChange,
  className,
}: {
  show: boolean;
  favoritePint: string | null;
  onFavoritePintChange: (beerId: string | null) => void;
  drinkBrand: string;
  onDrinkBrandChange: (drinkBrand: string) => void;
  className: string;
}) {
  if (!show) return null;
  return (
    <div className={className}>
      <FavoritePintPicker
        value={favoritePint}
        onChange={onFavoritePintChange}
        drinkBrand={drinkBrand}
        onDrinkBrandChange={onDrinkBrandChange}
      />
    </div>
  );
}

/**
 * A search that ran, over an index that had venues, and matched none of them.
 * All four have to hold: a still-loading index, an empty index and an empty
 * query are three other findings, and none of them is "no venues match".
 */
function searchFoundNothing(input: {
  searchSettled: boolean;
  searchableVenueCount: number;
  trimmedQuery: string;
  filteredVenueCount: number;
}): boolean {
  return (
    input.searchSettled &&
    input.searchableVenueCount > 0 &&
    input.trimmedQuery !== "" &&
    input.filteredVenueCount === 0
  );
}

/**
 * The resting pint lane writes no drinkCategory, so a Pints press in the tray
 * is the tray's own to remember, and it shows the pint refinements for it.
 */
function trayChipFilters(filters: Filters, pintsPicked: boolean): Filters {
  return pintsPicked && !filters.drinkCategory
    ? { ...filters, drinkCategory: DEFAULT_DRINK_LANE }
    : filters;
}

/**
 * The pint category trayChipFilters lends the chips is not the reader's own:
 * once no refinement rides on it, the Pints lane writes its empty category.
 */
function trayChipChange(next: Filters, pintsPicked: boolean): Filters {
  return pintsPicked &&
    next.drinkCategory === DEFAULT_DRINK_LANE &&
    !next.drinkSubtype &&
    !next.topShelfOnly &&
    !next.drinkBrand
    ? { ...next, drinkCategory: "" }
    : next;
}

// Compact map chrome: search + Plan on the first row; drink lens / chips stay
// behind an optional expand so phones keep map mid-field free.
function planningControlLabel(open: boolean, walk: boolean, compact: boolean) {
  if (walk) return open ? "Close walk" : "View walk";
  if (compact) return open ? "Close" : "Plan";
  return open ? "Close plan" : PLAN_HEADING;
}

const UK_BASE_UNREAD: ReadonlySet<UkBaseStreamStatus> = new Set(["loading", "unavailable", "zoom_required"]);

type MapToolbarProps = {
  restaurantLayerAvailable?: boolean;
  query: string;
  onQueryChange: (query: string) => void;
  /**
   * Shared gazetteer search surface, configured by PubMap for desktop mode.
   * Null on a base-pub-only arrival, where no venue is priced to be found.
   */
  searchProps?: MapSearchSuggestProps | null;
  /** Legacy injection seam retained for isolated toolbar tests and callers. */
  searchContent?: ReactNode;
  desktopDiscovery?: ReactNode;
  budgetChip?: ReactNode;
  favoritePint: string | null;
  onFavoritePintChange: (beerId: string | null) => void;
  drinkFiltersActive: boolean;
  drinkCategory: string;
  drinkBrand: string;
  onDrinkBrandChange: (drinkBrand: string) => void;
  drinkControlLabel?: string;
  /** Put the map under one drink. The parent owns the single filter write. */
  onDrinkLaneChange: (lane: MapDrinkPick) => void;
  /** Completeness of the active lane's cross-venue read, for its own note. */
  drinkLaneStatus: CategoryPriceIndexStatus;
  drinkCoverage?: MapDrinkCoverage;
  /** The Spoons value lens, which shares this panel with the drink lanes. */
  spoonsValueOn: boolean;
  spoonsValueLens: SpoonsValueLensState;
  onSpoonsValueChange: (on: boolean) => void;
  /** Active "Drink like..." persona id, or null when the lens is off. */
  personaId: string | null;
  /** Select a persona (or null to clear); the parent rides the drink filter. */
  onPersonaSelect: (persona: PersonaDrink | null) => void;
  /** The DrinkCategory that fits tonight, for the persona fits-tonight sort. */
  personaTonightCategory: DrinkCategory | null;
  planningOpen: boolean;
  walkActive?: boolean;
  detailOpen: boolean;
  desktopLaneActive: boolean;
  /** From 769px the venue drawer is a side panel, not a modal (PubMap's `drawerSideLaneViewport`). */
  drawerBesideMap: boolean;
  /** The open pub stands in the list column, so it takes no width from the map lane. */
  detailInListColumn?: boolean;
  /** The plan stands in the list column too. */
  planInListColumn?: boolean;
  /**
   * The landmark story is in the left drawer, the planner's frame, so the
   * toolbar leaves its lane the way it leaves the planner's. Never true while
   * the planner or a venue drawer is open (PubMap's `storyDrawerOpen`).
   */
  storyOpen?: boolean;
  onTogglePlanning: () => void;
  filters: Filters;
  onFiltersChange: (filters: Filters) => void;
  /** True once the slim venue index has settled, including a failed/empty load. */
  searchSettled: boolean;
  /** Count after the query and all current map filters have been applied. */
  filteredVenueCount: number;
  /** Last orders is on and its hours could not be read. */
  lastOrdersFailed?: boolean;
  /** The reader picked a place from the search list for the query in the box. */
  searchPicked: boolean;
  /** The read of `searchProps.ukBasePubs`: an empty list is an answer only once it is read. */
  ukBaseStatus: UkBaseStreamStatus;
  savedOnly: boolean;
  /** Number of venues available to search; zero means the index is unavailable/empty. */
  searchableVenueCount: number;
  /** Per-zone median pint index for the zone picker's tappable detail. */
  zoneIndex: ZonePintIndex;
  /** Active city for the map switcher (defaults to London). */
  cityId?: CityId;
  /**
   * What the chip is a claim ABOUT. The switcher falls back to the city's own
   * display name, but once a reader picks an area the chip names that area -
   * "Map area: Camden" is the one sentence on this control that really is a
   * claim about the area, so it may not keep saying London.
   */
  cityLabel?: string;
  /** Camera is outside the priced city box — national browse entry softens the switcher. */
  outsideCurated?: boolean;
  /** First city-switcher row: use the map's existing location flow. */
  onUseMyLocation?: () => void;
  onOpenChooseArea?: () => void;
  onOpenDestination?: () => void;
  locationBusy?: boolean;
  experienceLens: MapExperienceLens;
  experienceSummary: string;
  onExperienceLensChange: (lens: MapExperienceLens) => void;
  /**
   * The venue-type toggles, at 641px and wider (PlanAstra item 9). Off the
   * curated city they stay only while they hide something. Absent on a phone,
   * which reads the same toggles in its Filters sheet.
   */
  venueKindVisibility: VenueKindVisibility;
  venueKindsOnlyWhileHiding?: boolean;
  onVenueKindVisibilityChange: (next: VenueKindVisibility) => void;
};

export default function MapToolbar({
  restaurantLayerAvailable,
  query,
  onQueryChange,
  searchProps,
  searchContent,
  desktopDiscovery,
  budgetChip,
  favoritePint,
  onFavoritePintChange,
  drinkFiltersActive,
  drinkCategory,
  drinkBrand,
  onDrinkBrandChange,
  drinkControlLabel,
  onDrinkLaneChange,
  drinkLaneStatus,
  drinkCoverage,
  spoonsValueOn,
  spoonsValueLens,
  onSpoonsValueChange,
  personaId,
  onPersonaSelect,
  personaTonightCategory,
  planningOpen,
  walkActive = false,
  detailOpen,
  desktopLaneActive,
  drawerBesideMap,
  detailInListColumn = false,
  planInListColumn = false,
  storyOpen = false,
  onTogglePlanning,
  filters,
  onFiltersChange,
  searchSettled,
  filteredVenueCount,
  lastOrdersFailed = false,
  searchPicked,
  ukBaseStatus,
  savedOnly,
  searchableVenueCount,
  zoneIndex,
  cityId = DEFAULT_CITY_ID,
  cityLabel,
  outsideCurated = false,
  onUseMyLocation,
  onOpenChooseArea,
  onOpenDestination,
  locationBusy = false,
  experienceLens,
  experienceSummary,
  onExperienceLensChange,
  venueKindVisibility,
  venueKindsOnlyWhileHiding,
  onVenueKindVisibilityChange,
}: MapToolbarProps) {
  // The drink lane is closed at rest, and its control names the
  // lane so a map showing cocktail prices never looks like the pint map.
  const [laneOpen, setLaneOpen] = useState(false);
  // The tray never rides a surface that has just opened. A pub drawer or the
  // planner is the reader's next question, and the tray sat open over the
  // mapped route until they closed it by hand. Adjusted while rendering, on the
  // edge only, so a reader who reopens the tray beside an open drawer keeps it.
  const openSurfaces =
    (detailOpen ? 1 : 0) | (planningOpen ? 2 : 0) | (storyOpen ? 4 : 0);
  const [surfacesWereOpen, setSurfacesWereOpen] = useState(openSurfaces);
  if (openSurfaces !== surfacesWereOpen) {
    setSurfacesWereOpen(openSurfaces);
    if (openSurfaces & ~surfacesWereOpen) setLaneOpen(false);
  }
  // Reopening the tray starts at rest again (trayChipFilters).
  const [pintsPicked, setPintsPicked] = useState(false);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  useMapCanvasTrapExemption(toolbarRef, detailOpen, drawerBesideMap);
  const drinkChoicesRef = useRef<HTMLDivElement | null>(null);
  const closeDrinkChoices = () => {
    setLaneOpen(false);
    toolbarRef.current?.querySelector<HTMLButtonElement>(".mapToolbarDrinkLaneBtn")?.focus();
  };
  useDismissOnEscape(laneOpen, closeDrinkChoices, drinkChoicesRef);
  useEffect(() => {
    if (!laneOpen) return;
    const outside = (event: PointerEvent) => {
      const toggle = toolbarRef.current?.querySelector(".mapToolbarDrinkLaneBtn");
      if (event.target instanceof Node && !drinkChoicesRef.current?.contains(event.target) && !toggle?.contains(event.target)) {
        setLaneOpen(false);
      }
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [laneOpen]);

  const {
    value: laneOffset,
    animateTo: animateLaneOffset,
    jumpTo: jumpLaneOffset,
  } = useSpringValue(0, {
    response: 0.38,
    dampingRatio: 1,
  });
  const laneSyncReadyRef = useRef(false);
  const [isMobile, setIsMobile] = useState<boolean | null>(null);
  // The banners below the toolbar dock against its rendered bottom edge. That
  // edge moves when the lens or drink panels open, so the toolbar publishes its
  // own height rather than every sibling copying a constant that goes stale.
  // The fair pint card mounts outside the shell, so the bottom edge goes on the
  // root as well. The nav above sets the toolbar's top, so its resize counts.
  useEffect(() => {
    const node = toolbarRef.current;
    const shell = node?.closest<HTMLElement>(".appShell");
    if (!node || !shell || typeof ResizeObserver === "undefined") return;
    const root = document.documentElement;
    const publish = () => {
      const bounds = node.getBoundingClientRect();
      shell.style.setProperty("--map-toolbar-resting-height", `${Math.round(bounds.height)}px`);
      root.style.setProperty("--map-toolbar-bottom", `${Math.ceil(bounds.bottom)}px`);
    };
    const observer = new ResizeObserver(publish);
    observer.observe(node);
    const nav = document.querySelector(".siteNavBarFloating");
    if (nav) observer.observe(nav);
    window.addEventListener("resize", publish);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", publish);
      shell.style.removeProperty("--map-toolbar-resting-height");
      root.style.removeProperty("--map-toolbar-bottom");
    };
  }, []);
  useLayoutEffect(() => {
    const toolbar = toolbarRef.current;
    const shell = toolbar?.closest<HTMLElement>(".appShell");
    if (!toolbar || !shell) return;
    if (!desktopLaneActive) {
      laneSyncReadyRef.current = false;
      jumpLaneOffset(0);
      return;
    }

    const leftOpen = (planningOpen && !planInListColumn) || storyOpen;
    const drawerSelector = detailOpen
      ? ".mapDrawer.right.open"
      : leftOpen
        ? ".mapDrawer.left.open"
        : null;
    const drawer = drawerSelector
      ? shell.querySelector<HTMLElement>(drawerSelector)
      : null;
    const sync = (immediate = false) => {
      const width = drawer?.getBoundingClientRect().width ?? 0;
      const target = toolbarLaneTarget(detailOpen, leftOpen, width, Boolean(shell.querySelector(":scope > .mapSplitList")));
      if (immediate) {
        jumpLaneOffset(target);
      } else {
        animateLaneOffset(target);
      }
    };
    sync(!laneSyncReadyRef.current);
    laneSyncReadyRef.current = true;
    if (!drawer || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => sync());
    observer.observe(drawer);
    return () => observer.disconnect();
  }, [
    animateLaneOffset,
    desktopLaneActive,
    detailOpen,
    jumpLaneOffset,
    planInListColumn,
    planningOpen,
    storyOpen,
  ]);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 640px)");
    const sync = () => {
      // Defer setState out of the effect body (react-hooks/set-state-in-effect).
      void Promise.resolve().then(() => setIsMobile(mq.matches));
    };
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);
  const activeLane = activeDrinkLane(drinkCategory);
  const activePick = activeMapDrinkPick({ drinkCategory, drinkSubtype: filters.drinkSubtype });
  const laneLabel = drinkControlLabel ?? mapDrinkPickOption(activePick).label;
  // Every drink control is stood down while an experience view owns the map,
  // and brand is a pint-only refinement on top of that.
  const laneAvailable = experienceLens === "all";
  const showPintBrand = laneAvailable && activeLane === "beer" && cityId === DEFAULT_CITY_ID && !outsideCurated;
  const trimmedQuery = query.trim();
  const noVenueMatches = !detailOpen && !searchPicked && !UK_BASE_UNREAD.has(ukBaseStatus) && searchFoundNothing({
    searchSettled,
    searchableVenueCount,
    trimmedQuery,
    filteredVenueCount,
  });
  // The count holds our own venues only. The map and the search list also carry
  // the OpenStreetMap pubs and bars.
  const basePubs = searchProps?.ukBasePubs;
  const showNoSearchMatches = useMemo(
    () => noVenueMatches && !namesBasePlace(basePubs ?? [], trimmedQuery),
    [basePubs, noVenueMatches, trimmedQuery],
  );
  const narrowed = savedOnly || Boolean(budgetChip) || experienceLens !== "all" || mapFiltersNarrow(filters);
  // The list reads the other cities, areas and stations too, and loads them on this focus.
  function openSearchList() {
    const field = toolbarRef.current?.querySelector<HTMLInputElement>(".mapToolbarSearch input");
    field?.focus();
    field?.click();
  }
  const changeExperienceLens = (next: MapExperienceLens) => {
    // An experience view stands every drink control down, so the drink panel
    // may not stay open under it.
    if (next !== "all") setLaneOpen(false);
    onExperienceLensChange(next);
  };

  return (
    <div
      ref={toolbarRef}
      className="mapToolbar"
      data-drawer-lane={drawerLaneAttribute(desktopLaneActive, openSurfaces & ~((detailInListColumn ? 1 : 0) | (planInListColumn ? 2 : 0)))}
      // Beside the side drawer the bar sits in the lane the drawer leaves,
      // drawn at full strength, so it takes clicks and Tab like it looks. It is
      // an exempt surface of the drawer's focus trap (lib/useFocusTrap.ts).
      // Below 769px the drawer is a bottom sheet and the trap keeps the bar.
      {...(drawerBesideMap ? { [FOCUS_TRAP_EXEMPT_ATTRIBUTE]: "" } : null)}
      // The lane is measured on the map stage, not the window: from 1024px the
      // list beside the map takes the window's left edge (MapSplitList), so the
      // stage, and the bar centred on it, start at the list's right edge.
      style={
        desktopLaneActive
          ? {
              transform: `translateX(calc(-50% + ${laneOffset}px))`,
              width: `min(var(--desktop-map-surface-width), calc(100% - 32px - ${Math.abs(laneOffset) * 2}px))`,
              maxWidth: "none",
              transition: "none",
            }
          : undefined
      }
      // No search control on a base-pub-only arrival, so no search landmark:
      // navigating by landmark to a region with nothing to search is a dead end.
      role={searchProps || searchContent ? "search" : undefined}
    >
      <div className="mapToolbarRow">
        {searchProps || searchContent ? (
          <div className="mapToolbarSearch">
            {searchProps ? (
              <ToolbarSearch {...searchProps} />
            ) : searchContent}
          </div>
        ) : null}

        {/* The venue types, behind ONE control. Held until the viewport has answered,
            because a phone reads the same toggles in its Filters sheet. */}
        {isMobile === false ? (
          <MapVenueKindFilter
            restaurantLayerAvailable={restaurantLayerAvailable}
            featureFilterCount={activeVenueFeatureCount(filters)}
            featureFilters={<VenueFeatureFilters filters={filters} onChange={onFiltersChange} resultCount={searchSettled ? filteredVenueCount : null} lastOrdersFailed={lastOrdersFailed} />}
            visibility={venueKindVisibility}
            onlyWhileHiding={venueKindsOnlyWhileHiding}
            experienceLens={experienceLens}
            experienceSummary={experienceSummary}
            lensAllSelected={!drinkFiltersActive}
            onExperienceLensChange={changeExperienceLens}
            zone={cityId === DEFAULT_CITY_ID && laneAvailable ? filters.zone : null}
            zoneIndex={zoneIndex}
            onZoneChange={(zone: string) => onFiltersChange({ ...filters, zone })}
            onChange={onVenueKindVisibilityChange}
          />
        ) : null}

        {laneAvailable ? (
          <DrinkLaneButton
            laneLabel={laneLabel}
            laneSelected={activeLane !== "beer"}
            open={laneOpen}
            onToggle={() => {
              setLaneOpen((open) => !open);
              setPintsPicked(false);
            }}
          />
        ) : null}

        <button
          type="button"
          className={planningOpen ? "planBtn active" : "planBtn"}
          onClick={onTogglePlanning}
          aria-pressed={planningOpen}
          aria-label={planningControlLabel(planningOpen, walkActive, false)}
        >
          <Route size={16} aria-hidden="true" />
          {/* One label only — the old CSS-hidden sibling span still leaked into
              textContent/AT trees as a doubled label. */}
          <span className={isMobile === true ? "planBtnShort" : "planBtnFull"}>
            {planningControlLabel(planningOpen, walkActive, isMobile === true)}
          </span>
        </button>

        <CitySwitcher
          cityId={cityId}
          triggerLabel={cityLabel}
          outsideCurated={outsideCurated}
          onUseMyLocation={onUseMyLocation}
          onOpenArea={onOpenChooseArea}
          onOpenDestination={onOpenDestination}
          leaveMap={searchProps?.leaveMap}
          locationBusy={locationBusy}
        />
        {desktopDiscovery}
        {budgetChip}
      </div>
      <ContinuePlan cityId={cityId} hidden={Boolean(openSurfaces || laneOpen || walkActive)} />

      {/* Everything about the drink, behind the one control that names the drink. */}
      {laneOpen && laneAvailable ? (
        <div ref={drinkChoicesRef} className="mapToolbarDrinkChoices" role="region" aria-label="Drink choices">
          <DrinkLanePicker
            lane={activePick}
            pintBrand={showPintBrand ? drinkBrand : undefined}
            status={drinkLaneStatus}
            coverage={drinkCoverage}
            onClose={closeDrinkChoices}
            onChange={(lane) => {
              setPintsPicked(lane === DEFAULT_DRINK_LANE);
              onDrinkLaneChange(lane);
            }}
          />
          <SpoonsValueLensControl
            on={spoonsValueOn}
            state={spoonsValueLens}
            onChange={onSpoonsValueChange}
          />
          <div className="mapToolbarDrinks isOpen">
            <PintBrandSlot
              show={showPintBrand}
              favoritePint={favoritePint}
              onFavoritePintChange={onFavoritePintChange}
              drinkBrand={drinkBrand}
              onDrinkBrandChange={onDrinkBrandChange}
              className="mapToolbarDrinksLens"
            />
            <DrinkShapeChips
              filters={trayChipFilters(filters, pintsPicked)}
              onFiltersChange={(next) =>
                onFiltersChange(trayChipChange(next, pintsPicked))
              }
              categories={false}
            />
            <div className="mapToolbarDrinksLens">
              <PersonaLensPicker
                personaId={personaId}
                onSelect={onPersonaSelect}
                tonightCategory={personaTonightCategory}
              />
            </div>
          </div>
        </div>
      ) : null}

      {showNoSearchMatches ? (
        <div
          className="mapToolbarSearchStatus"
          role="status"
          aria-live="polite"
          aria-atomic="true"
        >
          <span className="mapToolbarSearchStatusCopy">
            No venues on this map match{" "}
            <span className="mapToolbarSearchQuoted">
              “
              <span className="mapToolbarSearchQuery" title={trimmedQuery}>
                {trimmedQuery}
              </span>
              ”
            </span>
            {narrowed ? " with your current filters" : ""}.
          </span>
          <span className="mapToolbarSearchActions">
            {searchProps ? (
              <button type="button" className="mapToolbarSearchRecovery" onClick={openSearchList}>
                Search all places
              </button>
            ) : null}
            <button
              type="button"
              className="mapToolbarSearchRecovery"
              onClick={() => onQueryChange("")}
            >
              Clear search
            </button>
          </span>
        </div>
      ) : null}

      {/* Wild switch preview (components/wild/PalHopGate.tsx): renders nothing
          while the switch is off. The control itself is portalled to the map edge. */}
      <PalHopGate cityId={cityId} drinkLaneSelected={activeLane !== DEFAULT_DRINK_LANE} experienceView={experienceLens} />
    </div>
  );
}
